/* Gin Duel API: accounts, saved games, the daily leaderboard and challenges.

   Everything lives in one SQLite-backed Durable Object (GinDuelStore), so no
   database has to be created in the dashboard: the migration in
   wrangler.jsonc provisions it on deploy. The Worker forwards /api/gin/* here.

   Scores are never taken from the browser. A finished game is re-played from
   its move log with the same engine the page uses, and the server records the
   score that re-play produces. Saved progress may only grow (no take-backs).

   Routes (all JSON):
     POST /api/gin/auth/signup   {name, password}
     POST /api/gin/auth/login    {name, password}
     POST /api/gin/auth/logout
     GET  /api/gin/me
     GET  /api/gin/daily?day=YYYY-MM-DD       today's deal and my game on it
     POST /api/gin/daily/start   {day}        start (or resume) the ranked daily
     POST /api/gin/games         {level, hands} or {challenge}
     GET  /api/gin/games?status=active|done   my games
     GET  /api/gin/games/:id                  one game (others' only once you've played that deck)
     PUT  /api/gin/games/:id     {moves, hints}   save progress
     POST /api/gin/games/:id/finish {moves, hints}
     GET  /api/gin/board/daily?day=           daily leaderboard
     GET  /api/gin/board/week?day=            seven-day leaderboard
     GET  /api/gin/challenges/:id             challenge standings
     GET  /api/gin/daily/vs/:gameId           a daily challenge: someone's finished daily, to beat
     POST /api/gin/daily/vs/:gameId/join      put my finished daily into that head-to-head
     GET  /api/gin/daily/duels?day=           my daily head-to-heads for a day
     GET  /api/gin/stats                      my lifetime stats */

import { DurableObject } from 'cloudflare:workers';
import { replay } from '../js/engine.js';
import { LEVELS } from '../js/bot.js';
import { DAILY_HANDS, isDay, dailyLevel, dayNumber, shiftDay } from '../js/daily.js';
import { computeStats } from '../js/stats.js';

const PREFIX = '/api/gin/';
const SESSION_DAYS = 60;
const COOKIE = 'gd_s';
const PBKDF2_ITERATIONS = 100000;
const MAX_BODY = 8192;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{1,18}[A-Za-z0-9]$/;
const MOVES_RE = /^[01A-Za-z!_]*$/;

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
const fail = (status, error) => json({ error }, status);

// ---------------------------------------------------------------- Worker side
// Call from the site's Worker for any /api/gin/* request.
export function handleGin(request, env) {
  const stub = env.GIN.get(env.GIN.idFromName('global'));
  return stub.fetch(request);
}

// ---------------------------------------------------------------- helpers
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const randomHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';
const randomId = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => ID_CHARS[b % 32]).join('');
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = Uint8Array.from(saltHex.match(/../g), h => parseInt(h, 16));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS }, key, 256);
  return hex(bits);
}

function sameString(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const utcToday = () => new Date().toISOString().slice(0, 10);
// Everyone plays "today" on their own clock, so accept the days some time zone is on.
const playableDay = day => isDay(day) && Math.abs(dayNumber(day) - dayNumber(utcToday())) <= 1;

function summarize(results) {
  return results.map(r => ({ t: r.type, w: r.winner === 'player' ? 'p' : r.winner === 'bot' ? 'b' : null, p: r.points, s: r.playerScore }));
}

function cookieToken(request) {
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)gd_s=([a-f0-9]{64})/);
  return m ? m[1] : null;
}

function sessionCookie(token, request, maxAge) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${token}; Path=/api/gin; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

// ---------------------------------------------------------------- the store
export class GinDuelStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE,
        salt TEXT NOT NULL,
        hash TEXT NOT NULL,
        created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS challenges (
        id TEXT PRIMARY KEY,
        seed TEXT NOT NULL,
        hands INTEGER NOT NULL,
        level TEXT NOT NULL,
        creator INTEGER NOT NULL,
        created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        mode TEXT NOT NULL,
        seed TEXT NOT NULL,
        hands INTEGER NOT NULL,
        level TEXT NOT NULL,
        challenge TEXT,
        day TEXT,
        moves TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        total INTEGER,
        summary TEXT,
        hints INTEGER NOT NULL DEFAULT 0,
        created INTEGER NOT NULL,
        updated INTEGER NOT NULL,
        finished INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS games_daily_once ON games (user_id, day) WHERE mode = 'daily';
      CREATE UNIQUE INDEX IF NOT EXISTS games_challenge_once ON games (user_id, challenge) WHERE challenge IS NOT NULL;
      CREATE INDEX IF NOT EXISTS games_user ON games (user_id, updated);
      CREATE INDEX IF NOT EXISTS games_day ON games (day, status);
      CREATE INDEX IF NOT EXISTS games_challenge ON games (challenge, status);
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      -- Daily challenges: "host" is the challenger's daily game, "game" the
      -- daily game of someone who took the challenge on the same day.
      CREATE TABLE IF NOT EXISTS daily_rivals (
        host TEXT NOT NULL,
        game TEXT NOT NULL,
        created INTEGER NOT NULL,
        PRIMARY KEY (host, game)
      );
      CREATE INDEX IF NOT EXISTS daily_rivals_game ON daily_rivals (game);
    `);
    this.hits = new Map();
  }

  // ---- small SQL helpers
  all(q, ...b) { return this.sql.exec(q, ...b).toArray(); }
  first(q, ...b) { return this.sql.exec(q, ...b).toArray()[0] ?? null; }
  run(q, ...b) { this.sql.exec(q, ...b); }

  limited(key, max, windowMs) {
    const now = Date.now();
    const h = this.hits.get(key);
    if (!h || now - h.start > windowMs) {
      if (this.hits.size > 20000) this.hits.clear();
      this.hits.set(key, { start: now, n: 1 });
      return false;
    }
    h.n += 1;
    return h.n > max;
  }

  secret() {
    let row = this.first("SELECT v FROM meta WHERE k = 'daily_secret'");
    if (!row) {
      this.run("INSERT INTO meta (k, v) VALUES ('daily_secret', ?)", randomHex(32));
      row = this.first("SELECT v FROM meta WHERE k = 'daily_secret'");
    }
    return row.v;
  }

  async dailySeed(day) {
    return 'd' + (await sha256(`${this.secret()}|daily|${day}`)).slice(0, 20);
  }

  async user(request) {
    const token = cookieToken(request);
    if (!token) return null;
    const row = this.first(
      'SELECT u.id, u.name, u.created, s.expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?',
      await sha256(token),
    );
    if (!row || row.expires < Date.now()) return null;
    return { id: row.id, name: row.name, created: row.created };
  }

  async startSession(userId, request) {
    const token = randomHex(32);
    this.run('INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)',
      await sha256(token), userId, Date.now() + SESSION_DAYS * 86400000);
    if (Math.random() < 0.05) this.run('DELETE FROM sessions WHERE expires < ?', Date.now());
    return sessionCookie(token, request, SESSION_DAYS * 86400);
  }

  // ---- shaping rows for the page
  gameOut(g, { withSeed = true } = {}) {
    return {
      id: g.id, mode: g.mode, hands: g.hands, level: g.level, challenge: g.challenge, day: g.day,
      status: g.status, total: g.total, hints: g.hints, created: g.created, updated: g.updated,
      finished: g.finished, summary: g.summary ? JSON.parse(g.summary) : null,
      ...(withSeed ? { seed: g.seed, moves: g.moves } : {}),
      ...(g.name ? { player: g.name } : {}),
    };
  }

  standings(where, binding, me) {
    const binds = Array.isArray(binding) ? binding : [binding];
    const rows = this.all(
      `SELECT g.id, g.total, g.summary, g.hints, g.finished, u.name, u.id AS uid
       FROM games g JOIN users u ON u.id = g.user_id
       WHERE ${where} AND g.status = 'done'
       ORDER BY g.total DESC, g.hints ASC, g.finished ASC LIMIT 200`,
      ...binds,
    );
    let place = 0, prev = null;
    return rows.map((r, i) => {
      if (r.total !== prev) { place = i + 1; prev = r.total; }
      return { place, game: r.id, name: r.name, total: r.total, hints: r.hints,
        summary: JSON.parse(r.summary), me: me ? r.uid === me.id : false };
    });
  }

  // ---------------------------------------------------------------- routing
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname.slice(PREFIX.length).replace(/\/+$/, '');
    const method = request.method;
    const ip = request.headers.get('cf-connecting-ip') || 'local';

    let body = {};
    if (method === 'POST' || method === 'PUT') {
      if (!(request.headers.get('content-type') || '').includes('application/json')) return fail(415, 'Send JSON.');
      const text = await request.text();
      if (text.length > MAX_BODY) return fail(413, 'Too large.');
      try { body = text ? JSON.parse(text) : {}; } catch { return fail(400, 'Invalid JSON.'); }
      if (typeof body !== 'object' || body === null || Array.isArray(body)) return fail(400, 'Invalid JSON.');
      if (this.limited('w:' + ip, 240, 60000)) return fail(429, 'Slow down a little.');
    }

    try {
      const me = await this.user(request);
      const seg = path.split('/');

      if (path === 'health') return json({ ok: true });
      if (path === 'auth/signup' && method === 'POST') return this.signup(body, request, ip);
      if (path === 'auth/login' && method === 'POST') return this.login(body, request, ip);
      if (path === 'auth/logout' && method === 'POST') return this.logout(request);
      if (path === 'me' && method === 'GET') return json({ user: me });
      if (path === 'daily' && method === 'GET') return this.daily(url, me);
      if (path === 'daily/start' && method === 'POST') return this.startDaily(body, me);
      if (path === 'daily/duels' && method === 'GET') return this.dailyDuels(url, me);
      if (seg[0] === 'daily' && seg[1] === 'vs' && seg.length === 3 && method === 'GET') return this.dailyVs(seg[2], me);
      if (seg[0] === 'daily' && seg[1] === 'vs' && seg.length === 4 && seg[3] === 'join' && method === 'POST') return this.joinVs(seg[2], me);
      if (path === 'games' && method === 'POST') return this.newGame(body, me);
      if (path === 'games' && method === 'GET') return this.myGames(url, me);
      if (seg[0] === 'games' && seg.length === 2 && method === 'GET') return this.getGame(seg[1], me);
      if (seg[0] === 'games' && seg.length === 2 && method === 'PUT') return this.saveGame(seg[1], body, me);
      if (seg[0] === 'games' && seg.length === 3 && seg[2] === 'finish' && method === 'POST') return this.finishGame(seg[1], body, me);
      if (path === 'board/daily' && method === 'GET') return this.dailyBoard(url, me);
      if (path === 'board/week' && method === 'GET') return this.weekBoard(url, me);
      if (seg[0] === 'challenges' && seg.length === 2 && method === 'GET') return this.challenge(seg[1], me);
      if (path === 'stats' && method === 'GET') return this.stats(me);
      return fail(404, 'Not found.');
    } catch (err) {
      console.error('gin api error', err && err.stack || err);
      return fail(500, 'Something went wrong on our side.');
    }
  }

  // ---------------------------------------------------------------- auth
  async signup({ name, password }, request, ip) {
    if (this.limited('signup:' + ip, 8, 3600000)) return fail(429, 'Too many new accounts from here. Try later.');
    name = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
    if (!NAME_RE.test(name)) return fail(400, 'Names are 3–20 letters or numbers (spaces, _ . - allowed inside).');
    if (typeof password !== 'string' || password.length < 6 || password.length > 200) return fail(400, 'Use a password of at least 6 characters.');
    const key = name.toLowerCase();
    if (this.first('SELECT id FROM users WHERE name_key = ?', key)) return fail(409, 'That name is taken.');
    const salt = randomHex(16);
    const hash = await hashPassword(password, salt);
    // Re-check after the await: another request may have claimed the name meanwhile.
    if (this.first('SELECT id FROM users WHERE name_key = ?', key)) return fail(409, 'That name is taken.');
    const row = this.sql.exec('INSERT INTO users (name, name_key, salt, hash, created) VALUES (?, ?, ?, ?, ?) RETURNING id, name, created',
      name, key, salt, hash, Date.now()).one();
    const cookie = await this.startSession(row.id, request);
    return json({ user: { id: row.id, name: row.name, created: row.created } }, 200, { 'set-cookie': cookie });
  }

  async login({ name, password }, request, ip) {
    if (this.limited('login:' + ip, 30, 600000)) return fail(429, 'Too many tries. Wait a few minutes.');
    const key = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').toLowerCase() : '';
    if (this.limited('login-name:' + key, 12, 600000)) return fail(429, 'Too many tries for that name. Wait a few minutes.');
    const u = key ? this.first('SELECT id, name, created, salt, hash FROM users WHERE name_key = ?', key) : null;
    if (!u || typeof password !== 'string') return fail(401, 'Wrong name or password.');
    const hash = await hashPassword(password, u.salt);
    if (!sameString(hash, u.hash)) return fail(401, 'Wrong name or password.');
    const cookie = await this.startSession(u.id, request);
    return json({ user: { id: u.id, name: u.name, created: u.created } }, 200, { 'set-cookie': cookie });
  }

  async logout(request) {
    const token = cookieToken(request);
    if (token) this.run('DELETE FROM sessions WHERE token = ?', await sha256(token));
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', request, 0) });
  }

  // ---------------------------------------------------------------- daily
  daily(url, me) {
    const day = url.searchParams.get('day') || utcToday();
    if (!isDay(day)) return fail(400, 'Bad day.');
    const mine = me ? this.first("SELECT * FROM games WHERE user_id = ? AND mode = 'daily' AND day = ?", me.id, day) : null;
    const count = this.first("SELECT COUNT(*) AS n FROM games WHERE mode = 'daily' AND day = ? AND status = 'done'", day).n;
    return json({ day, level: dailyLevel(day), hands: DAILY_HANDS, playable: playableDay(day), players: count, game: mine ? this.gameOut(mine) : null });
  }

  async startDaily({ day, via }, me) {
    if (!me) return fail(401, 'Sign in to play the ranked daily.');
    if (!playableDay(day)) return fail(400, 'That daily deal is closed.');
    let g = this.first("SELECT * FROM games WHERE user_id = ? AND mode = 'daily' AND day = ?", me.id, day);
    if (!g) {
      const now = Date.now();
      const id = randomId(12);
      this.run(`INSERT INTO games (id, user_id, mode, seed, hands, level, day, created, updated)
        VALUES (?, ?, 'daily', ?, ?, ?, ?, ?, ?)`, id, me.id, await this.dailySeed(day), DAILY_HANDS, dailyLevel(day), day, now, now);
      g = this.first('SELECT * FROM games WHERE id = ?', id);
    }
    if (typeof via === 'string') this.linkRival(via, g, me);
    return json({ game: this.gameOut(g) });
  }

  // ---------------------------------------------------------------- daily challenges
  // Someone finishes the daily and sends #/vs/<their game id>. Whoever opens it
  // plays the same day's deck; afterwards both see each other's score.
  hostGame(id) {
    const h = this.first("SELECT g.*, u.name FROM games g JOIN users u ON u.id = g.user_id WHERE g.id = ? AND g.mode = 'daily'", String(id));
    return h && h.status === 'done' ? h : null;
  }

  linkRival(hostId, g, me) {
    const h = this.hostGame(hostId);
    if (!h || h.day !== g.day || h.user_id === me.id) return false;
    this.run('INSERT OR IGNORE INTO daily_rivals (host, game, created) VALUES (?, ?, ?)', h.id, g.id, Date.now());
    return true;
  }

  vsEntries(hostId, me) {
    return this.standings('(g.id = ? OR g.id IN (SELECT game FROM daily_rivals WHERE host = ?))', [hostId, hostId], me);
  }

  dailyVs(id, me) {
    const h = this.hostGame(id);
    if (!h) return fail(404, 'That daily challenge doesn’t exist.');
    const mine = me ? this.first("SELECT id, status FROM games WHERE user_id = ? AND mode = 'daily' AND day = ?", me.id, h.day) : null;
    return json({
      host: { name: h.name, game: h.id, total: h.total, summary: JSON.parse(h.summary), me: me ? h.user_id === me.id : false },
      day: h.day, level: h.level, hands: h.hands, playable: playableDay(h.day),
      mine, canWatch: !!(mine && mine.status === 'done') || dayNumber(h.day) < dayNumber(utcToday()) - 1,
      entries: this.vsEntries(h.id, me),
    });
  }

  joinVs(id, me) {
    if (!me) return fail(401, 'Sign in first.');
    const h = this.hostGame(id);
    if (!h) return fail(404, 'That daily challenge doesn’t exist.');
    const g = this.first("SELECT * FROM games WHERE user_id = ? AND mode = 'daily' AND day = ?", me.id, h.day);
    if (!g) return fail(404, 'Play that day’s deal first.');
    this.linkRival(h.id, g, me);
    return json({ ok: true });
  }

  // Every head-to-head my daily game is part of: the ones I sent, and the ones I answered.
  dailyDuels(url, me) {
    if (!me) return fail(401, 'Sign in to see your duels.');
    const day = url.searchParams.get('day') || utcToday();
    if (!isDay(day)) return fail(400, 'Bad day.');
    const g = this.first("SELECT id, status FROM games WHERE user_id = ? AND mode = 'daily' AND day = ?", me.id, day);
    if (!g) return json({ day, duels: [] });
    const hosts = [g.id, ...this.all('SELECT host FROM daily_rivals WHERE game = ? ORDER BY created', g.id).map(r => r.host)];
    const duels = [];
    for (const hid of hosts) {
      const h = this.hostGame(hid);
      if (!h) continue;
      duels.push({ host: h.id, mine: hid === g.id, hostName: h.name, entries: this.vsEntries(h.id, me) });
    }
    return json({ day, duels });
  }

  // ---------------------------------------------------------------- games
  newGame(body, me) {
    if (!me) return fail(401, 'Sign in to save games.');
    if (this.limited('new:' + me.id, 40, 3600000)) return fail(429, 'That’s a lot of new games. Take a breather.');
    const now = Date.now();
    let ch;
    if (body.challenge) {
      ch = this.first('SELECT * FROM challenges WHERE id = ?', String(body.challenge));
      if (!ch) return fail(404, 'That challenge doesn’t exist.');
      const existing = this.first('SELECT * FROM games WHERE user_id = ? AND challenge = ?', me.id, ch.id);
      if (existing) return json({ game: this.gameOut(existing), existing: true });
    } else {
      const level = LEVELS.includes(body.level) ? body.level : null;
      const hands = [1, 3, 5].includes(body.hands) ? body.hands : null;
      if (!level || !hands) return fail(400, 'Pick a bot and a length.');
      let id;
      do { id = randomId(7); } while (this.first('SELECT id FROM challenges WHERE id = ?', id));
      this.run('INSERT INTO challenges (id, seed, hands, level, creator, created) VALUES (?, ?, ?, ?, ?, ?)',
        id, randomId(10), hands, level, me.id, now);
      ch = this.first('SELECT * FROM challenges WHERE id = ?', id);
    }
    const id = randomId(12);
    this.run(`INSERT INTO games (id, user_id, mode, seed, hands, level, challenge, created, updated)
      VALUES (?, ?, 'custom', ?, ?, ?, ?, ?, ?)`, id, me.id, ch.seed, ch.hands, ch.level, ch.id, now, now);
    return json({ game: this.gameOut(this.first('SELECT * FROM games WHERE id = ?', id)) });
  }

  myGames(url, me) {
    if (!me) return fail(401, 'Sign in to see your games.');
    const status = url.searchParams.get('status') === 'active' ? 'active' : 'done';
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 30));
    const rows = this.all(`SELECT * FROM games WHERE user_id = ? AND status = ? ORDER BY updated DESC LIMIT ?`, me.id, status, limit);
    return json({ games: rows.map(g => this.gameOut(g, { withSeed: status === 'active' })) });
  }

  // Others' games (seed and moves, for the replay viewer) are visible once
  // you've finished the same deck, or once a daily is over for everyone.
  getGame(id, me) {
    const g = this.first('SELECT g.*, u.name FROM games g JOIN users u ON u.id = g.user_id WHERE g.id = ?', id);
    if (!g) return fail(404, 'Game not found.');
    const mine = me && g.user_id === me.id;
    if (!mine) {
      if (g.status !== 'done') return fail(403, 'That game is still being played.');
      let allowed = false;
      if (g.mode === 'daily') {
        allowed = dayNumber(g.day) < dayNumber(utcToday()) - 1 ||
          (me && this.first("SELECT id FROM games WHERE user_id = ? AND mode = 'daily' AND day = ? AND status = 'done'", me.id, g.day));
      } else if (g.challenge) {
        allowed = me && this.first("SELECT id FROM games WHERE user_id = ? AND challenge = ? AND status = 'done'", me.id, g.challenge);
      }
      if (!allowed) return fail(403, 'Finish this deck yourself to watch how others played it.');
    }
    return json({ game: this.gameOut(g) });
  }

  ownGame(id, me) {
    if (!me) return [null, fail(401, 'Sign in again to keep saving.')];
    const g = this.first('SELECT * FROM games WHERE id = ?', id);
    if (!g || g.user_id !== me.id) return [null, fail(404, 'Game not found.')];
    return [g, null];
  }

  checkMoves(g, moves) {
    if (typeof moves !== 'string' || moves.length > 2000 || !MOVES_RE.test(moves)) return 'Bad move log.';
    if (!moves.startsWith(g.moves)) return 'Moves can’t be taken back.';
    if (moves.split('_').length > g.hands) return 'Too many hands.';
    return null;
  }

  saveGame(id, { moves, hints }, me) {
    const [g, err] = this.ownGame(id, me);
    if (err) return err;
    if (g.status !== 'active') return fail(409, 'That game is already finished.');
    const bad = this.checkMoves(g, moves);
    if (bad) return fail(400, bad);
    const h = Math.max(g.hints, Math.min(999, Number(hints) | 0));
    this.run('UPDATE games SET moves = ?, hints = ?, updated = ? WHERE id = ?', moves, g.mode === 'daily' ? 0 : h, Date.now(), id);
    return json({ ok: true });
  }

  finishGame(id, { moves, hints }, me) {
    const [g, err] = this.ownGame(id, me);
    if (err) return err;
    if (g.status === 'done') {
      if (moves === g.moves) return json({ game: this.gameOut(g), ...this.placeOf(g, me) });
      return fail(409, 'That game is already finished.');
    }
    const bad = this.checkMoves(g, moves);
    if (bad) return fail(400, bad);
    let r;
    try { r = replay(g.seed, g.hands, moves, g.level); }
    catch { return fail(400, 'Those moves don’t make a finished game on this deck.'); }
    const now = Date.now();
    const h = g.mode === 'daily' ? 0 : Math.max(g.hints, Math.min(999, Number(hints) | 0));
    this.run(`UPDATE games SET moves = ?, status = 'done', total = ?, summary = ?, hints = ?, updated = ?, finished = ? WHERE id = ?`,
      moves, r.total, JSON.stringify(summarize(r.results)), h, now, now, id);
    const done = this.first('SELECT * FROM games WHERE id = ?', id);
    return json({ game: this.gameOut(done), ...this.placeOf(done, me) });
  }

  placeOf(g, me) {
    const list = g.mode === 'daily'
      ? this.standings("g.mode = 'daily' AND g.day = ?", g.day, me)
      : this.standings('g.challenge = ?', g.challenge, me);
    const mine = list.find(e => e.game === g.id);
    return { place: mine ? mine.place : null, of: list.length };
  }

  // ---------------------------------------------------------------- boards
  dailyBoard(url, me) {
    const day = url.searchParams.get('day') || utcToday();
    if (!isDay(day)) return fail(400, 'Bad day.');
    const mine = me ? this.first("SELECT status FROM games WHERE user_id = ? AND mode = 'daily' AND day = ?", me.id, day) : null;
    return json({
      day, level: dailyLevel(day), hands: DAILY_HANDS, playable: playableDay(day),
      myStatus: mine ? mine.status : null,
      // Replays unlock once you've played the deck yourself or the day is over everywhere.
      canWatch: (mine && mine.status === 'done') || dayNumber(day) < dayNumber(utcToday()) - 1,
      entries: this.standings("g.mode = 'daily' AND g.day = ?", day, me),
    });
  }

  weekBoard(url, me) {
    const end = url.searchParams.get('day') || utcToday();
    if (!isDay(end)) return fail(400, 'Bad day.');
    const start = shiftDay(end, -6);
    const rows = this.all(
      `SELECT u.id AS uid, u.name, SUM(g.total) AS total, COUNT(*) AS days, MAX(g.total) AS best
       FROM games g JOIN users u ON u.id = g.user_id
       WHERE g.mode = 'daily' AND g.status = 'done' AND g.day >= ? AND g.day <= ?
       GROUP BY u.id ORDER BY total DESC, days DESC LIMIT 100`, start, end);
    let place = 0, prev = null;
    return json({
      start, end,
      entries: rows.map((r, i) => {
        if (r.total !== prev) { place = i + 1; prev = r.total; }
        return { place, name: r.name, total: r.total, days: r.days, best: r.best, me: me ? r.uid === me.id : false };
      }),
    });
  }

  challenge(id, me) {
    const ch = this.first('SELECT c.*, u.name FROM challenges c JOIN users u ON u.id = c.creator WHERE c.id = ?', id);
    if (!ch) return fail(404, 'That challenge doesn’t exist.');
    const mine = me ? this.first('SELECT * FROM games WHERE user_id = ? AND challenge = ?', me.id, id) : null;
    return json({
      id: ch.id, hands: ch.hands, level: ch.level, creator: ch.name, created: ch.created,
      game: mine ? this.gameOut(mine) : null,
      canWatch: !!(mine && mine.status === 'done'),
      entries: this.standings('g.challenge = ?', id, me),
    });
  }

  // ---------------------------------------------------------------- stats
  stats(me) {
    if (!me) return fail(401, 'Sign in to see your stats.');
    const rows = this.all("SELECT mode, level, day, total, summary, hints FROM games WHERE user_id = ? AND status = 'done'", me.id);
    return json({ stats: computeStats(rows.map(g => ({ ...g, summary: JSON.parse(g.summary || '[]') }))), user: me });
  }
}
