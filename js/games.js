// One interface for games, whether they live on the server (signed in) or in
// this browser (guest). The page only ever deals with these records:
//   { id, source: 'server'|'local', mode: 'daily'|'custom'|'link', seed, hands,
//     level, moves, status, total, summary, hints, day, challenge, rivals }
import { api } from './api.js';
import { localGames, pending, newLocalId } from './store.js';
import { replay } from './engine.js';
import { randomSeed } from './rng.js';
import { DAILY_HANDS, dailyLevel, guestDailySeed } from './daily.js';
import { summaryOf } from './ui.js';
import { session } from './session.js';

const fromServer = g => ({ ...g, source: 'server' });

export async function loadGame(id) {
  if (id.startsWith('L')) {
    const g = localGames.get(id);
    if (!g) throw new Error('That game isn’t saved in this browser.');
    return g;
  }
  const { game } = await api.get('games/' + encodeURIComponent(id));
  const g = fromServer(game);
  // Moves that didn't reach the server before a refresh or outage.
  const p = pending.get(id);
  if (g.status === 'active' && typeof p === 'string' && p.startsWith(g.moves) && p.length > g.moves.length) g.moves = p;
  return g;
}

// `via`: the game id of a daily challenge being answered, if any.
export async function startDaily(day, via = null) {
  if (session.user) {
    const { game } = await api.post('daily/start', via ? { day, via } : { day });
    return fromServer(game);
  }
  const existing = localGames.find(g => g.mode === 'daily' && g.day === day);
  if (existing) return existing;
  return localGames.put({
    id: newLocalId(), source: 'local', mode: 'daily', day, seed: guestDailySeed(day), hands: DAILY_HANDS,
    level: dailyLevel(day), moves: '', status: 'active', hints: 0, created: Date.now(),
  });
}

export async function newCustomGame({ level, hands }) {
  if (session.user) {
    const { game } = await api.post('games', { level, hands });
    return fromServer(game);
  }
  return localGames.put({
    id: newLocalId(), source: 'local', mode: 'custom', seed: randomSeed(), hands, level,
    moves: '', status: 'active', hints: 0, created: Date.now(), rivals: [],
  });
}

export async function acceptChallenge(code) {
  const { game } = await api.post('games', { challenge: code });
  return fromServer(game);
}

// A guest-style link (#c=…): the deck and everyone's moves travel in the URL.
export function linkGame({ seed, numHands, level, players }) {
  const existing = localGames.find(g => g.mode === 'link' && g.seed === seed && g.hands === numHands && g.level === level);
  if (existing) {
    const rivals = mergeRivals(existing.rivals || [], players);
    return localGames.put({ ...existing, rivals });
  }
  return localGames.put({
    id: newLocalId(), source: 'local', mode: 'link', seed, hands: numHands, level,
    moves: '', status: 'active', hints: 0, created: Date.now(), rivals: players,
  });
}

export function mergeRivals(list, more) {
  const out = list.slice();
  for (const p of more) {
    const i = out.findIndex(x => x.moves === p.moves || x.name === p.name);
    if (i >= 0) out[i] = p; else out.push(p);
  }
  return out;
}

// Save progress. Server saves are queued so they always arrive in order.
let chain = Promise.resolve();
export function saveMoves(game, moves, hints) {
  game.moves = moves;
  game.hints = hints;
  if (game.source === 'local') {
    localGames.put(game);
    return Promise.resolve(true);
  }
  pending.set(game.id, moves);
  chain = chain.then(async () => {
    try {
      await api.put('games/' + game.id, { moves, hints });
      if (pending.get(game.id) === moves) pending.clear(game.id);
      return true;
    } catch (e) {
      if (e.status && e.status < 500) pending.clear(game.id);
      return false;
    }
  });
  return chain;
}

export async function finishGame(game, moves, hints) {
  if (game.source === 'local') {
    const r = replay(game.seed, game.hands, moves, game.level);
    const done = localGames.put({ ...game, moves, hints, status: 'done', total: r.total, summary: summaryOf(r.results), finished: Date.now() });
    return { game: done, place: null, of: null };
  }
  await chain;
  const res = await api.post(`games/${game.id}/finish`, { moves, hints });
  pending.clear(game.id);
  return { ...res, game: fromServer(res.game) };
}

export async function listGames(status) {
  if (session.user) {
    const { games } = await api.get(`games?status=${status}&limit=100`);
    return games.map(fromServer);
  }
  return localGames.list(status);
}
