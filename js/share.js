// Challenge links. Everything lives in the URL hash, so no server is needed:
//   #c=<base64url JSON {v, s: seed, n: hands, d: bot level, p: [[name, moveLog], ...], t?: daily day}>
// v1 links (before bot levels) are played against the original 'classic' bot.
// Scores are never trusted from the link: each player's move log is re-played
// against the same deck to recompute their score.
import { replay } from './engine.js';
import { normalizeLevel } from './bot.js';

function toB64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64Url(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, ch => ch.charCodeAt(0)));
}

export function encodeChallenge({ seed, numHands, level = 'medium', players, day = null }) {
  return toB64Url(JSON.stringify({
    v: 2, s: seed, n: numHands, d: level, p: players.map(p => [p.name, p.moves]), ...(day ? { t: day } : {}),
  }));
}

export function decodeChallenge(code) {
  const d = JSON.parse(fromB64Url(code));
  if ((d.v !== 1 && d.v !== 2) || typeof d.s !== 'string' || !Number.isInteger(d.n) || d.n < 1 || d.n > 9) {
    throw new Error('Unrecognised challenge link');
  }
  const level = d.v === 1 ? 'classic' : normalizeLevel(d.d);
  const players = (Array.isArray(d.p) ? d.p : [])
    .filter(x => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string')
    .map(([name, moves]) => ({ name: name.slice(0, 24), moves }));
  const day = typeof d.t === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.t) ? d.t : null;
  return { seed: d.s.slice(0, 64), numHands: d.n, level, players, ...(day ? { day } : {}) };
}

// Re-play every player's moves; attaches verified results (or marks invalid).
export function verifyPlayers(seed, numHands, players, level = 'medium') {
  return players.map(p => {
    try {
      const r = replay(seed, numHands, p.moves, level);
      return { ...p, valid: true, results: r.results, total: r.total };
    } catch {
      return { ...p, valid: false, results: [], total: -Infinity };
    }
  });
}

// Add or replace a player (matched by move log, then by name).
export function mergePlayers(list, entry) {
  const out = list.filter(p => p.moves !== entry.moves && p.name !== entry.name);
  out.push(entry);
  return out;
}

export function challengeUrl(data) {
  const base = location.href.split('#')[0];
  return `${base}#c=${encodeChallenge(data)}`;
}
