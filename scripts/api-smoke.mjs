// End-to-end check of the API against a running server:
//   npm run dev   (in another terminal), then: node scripts/api-smoke.mjs [baseUrl]
import assert from 'node:assert/strict';
import { Match } from '../js/engine.js';
import { localDay } from '../js/daily.js';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';

function client() {
  let cookie = '';
  return async function call(method, path, body) {
    if (method !== 'GET' && !body) body = {};
    const res = await fetch(BASE + '/api/gin/' + path, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json() };
  };
}

// Play a whole match with a simple strategy, saving progress after each hand.
async function play(call, game, { saveEvery = true } = {}) {
  const m = new Match(game.seed, game.hands, game.level);
  while (!m.over) {
    const h = m.hand;
    while (h.phase !== 'over') {
      if (h.turn === 'bot') { h.botTurn(); continue; }
      h.autoTurn('player', 'medium');
    }
    m.recordHand();
    if (saveEvery && !m.over) {
      const r = await call('PUT', 'games/' + game.id, { moves: m.liveLog });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
  }
  return m;
}

const tag = Math.random().toString(36).slice(2, 7);
const a = client(), b = client(), anon = client();

let r = await a('POST', 'auth/signup', { name: 'Ann' + tag, password: 'hunter22' });
assert.equal(r.status, 200, JSON.stringify(r.data));
r = await a('POST', 'auth/signup', { name: 'ann' + tag, password: 'whatever' });
assert.equal(r.status, 409, 'names are unique, case-insensitively');
r = await b('POST', 'auth/signup', { name: 'Bo' + tag, password: 'secret66' });
assert.equal(r.status, 200);
r = await anon('POST', 'auth/login', { name: 'Ann' + tag, password: 'wrong' });
assert.equal(r.status, 401);
r = await anon('POST', 'auth/login', { name: 'ANN' + tag, password: 'hunter22' });
assert.equal(r.status, 200, 'login is case-insensitive on the name');
assert.equal((await anon('GET', 'me')).data.user.name, 'Ann' + tag);
await anon('POST', 'auth/logout');
assert.equal((await anon('GET', 'me')).data.user, null);

// ---- daily
const day = localDay();
r = await anon('POST', 'daily/start', { day });
assert.equal(r.status, 401, 'ranked daily needs an account');
r = await a('POST', 'daily/start', { day });
assert.equal(r.status, 200);
const dailyA = r.data.game;
assert.ok(dailyA.seed && !dailyA.seed.startsWith('daily-'), 'ranked seed is secret');
r = await a('POST', 'daily/start', { day });
assert.equal(r.data.game.id, dailyA.id, 'one daily per day');

const mA = await play(a, dailyA);
r = await a('POST', `games/${dailyA.id}/finish`, { moves: mA.moveLog.slice(0, -2) });
assert.equal(r.status, 400, 'an unfinished log is rejected');
r = await a('POST', `games/${dailyA.id}/finish`, { moves: mA.moveLog });
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.equal(r.data.game.total, mA.total, 'server re-play matches the client');
assert.equal(r.data.place, 1);
r = await a('PUT', 'games/' + dailyA.id, { moves: mA.moveLog });
assert.equal(r.status, 409, 'finished games are locked');

// Bo answers Ann's daily challenge link.
r = await anon('GET', 'daily/vs/' + dailyA.id);
assert.equal(r.status, 200);
assert.equal(r.data.host.total, mA.total);
assert.equal(r.data.host.name, 'Ann' + tag);
assert.ok(!('moves' in r.data.host) && !('seed' in r.data), 'a challenge doesn’t leak the deck');
r = await b('POST', 'daily/start', { day, via: dailyA.id });
const dailyB = r.data.game;
assert.equal(dailyB.seed, dailyA.seed, 'everyone gets the same daily deck');
r = await b('GET', 'games/' + dailyA.id);
assert.equal(r.status, 403, "can't watch someone's daily before playing it");
const mB = await play(b, dailyB);
r = await b('PUT', 'games/' + dailyB.id, { moves: '' });
assert.equal(r.status, 400, 'no take-backs');
r = await b('POST', `games/${dailyB.id}/finish`, { moves: mB.moveLog });
assert.equal(r.status, 200);
r = await b('GET', 'games/' + dailyA.id);
assert.equal(r.status, 200, 'replays unlock after playing');
assert.equal(r.data.game.moves, mA.moveLog);

r = await b('GET', 'daily/vs/' + dailyA.id);
assert.equal(r.data.entries.length, 2, 'both sides of the daily challenge show up');
assert.equal(r.data.mine.id, dailyB.id);
r = await a('GET', 'daily/duels?day=' + day);
assert.equal(r.data.duels.length, 1);
assert.ok(r.data.duels[0].mine && r.data.duels[0].entries.length === 2, 'the challenger sees who answered');
r = await b('GET', 'daily/duels?day=' + day);
assert.ok(!r.data.duels.find(d => d.host === dailyA.id).mine);
r = await a('POST', `daily/vs/${dailyA.id}/join`);
assert.equal((await a('GET', 'daily/vs/' + dailyA.id)).data.entries.length, 2, 'can’t answer your own challenge');
r = await anon('GET', 'daily/vs/nosuchgame12');
assert.equal(r.status, 404);

r = await anon('GET', 'board/daily?day=' + day);
const names = r.data.entries.map(e => e.name);
assert.ok(names.includes('Ann' + tag) && names.includes('Bo' + tag), JSON.stringify(r.data));
r = await b('GET', 'board/week?day=' + day);
assert.ok(r.data.entries.some(e => e.me));

// ---- challenge
r = await a('POST', 'games', { level: 'hard', hands: 1 });
assert.equal(r.status, 200);
const chA = r.data.game;
const mCA = await play(a, chA);
r = await a('POST', `games/${chA.id}/finish`, { moves: mCA.moveLog, hints: 2 });
assert.equal(r.data.game.hints, 2);
r = await anon('GET', 'challenges/' + chA.challenge);
assert.equal(r.status, 200);
assert.equal(r.data.entries.length, 1);
assert.equal(r.data.level, 'hard');
r = await b('POST', 'games', { challenge: chA.challenge });
const chB = r.data.game;
assert.equal(chB.seed, chA.seed);
r = await b('POST', 'games', { challenge: chA.challenge });
assert.equal(r.data.game.id, chB.id, 'one attempt per challenge');
const mCB = await play(b, chB);
r = await b('POST', `games/${chB.id}/finish`, { moves: mCB.moveLog });
assert.equal(r.status, 200);
assert.equal(r.data.of, 2);

// ---- stats and history
r = await a('GET', 'stats');
assert.equal(r.data.stats.games, 2);
assert.equal(r.data.stats.dailies, 1);
r = await a('GET', 'games?status=done');
assert.equal(r.data.games.length, 2);

console.log('API smoke test passed:', { dailyA: mA.total, dailyB: mB.total, challenge: [mCA.total, mCB.total] });
