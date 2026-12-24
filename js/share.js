// Challenge links. Everything lives in the URL hash, so no server is needed:
//   #c=<base64url JSON {v: rules, s: seed, n: hands, p: [[name, moveLog], ...]}>
// Scores are never trusted from the link: each player's move log is re-played
// against the same deck to recompute their score.
import { replay, RULES, LATEST_RULES } from './engine.js';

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

// The link was made by a newer version of the game than this page.
export class NewerLinkError extends Error {}

export function encodeChallenge({ seed, numHands, rules, players }) {
  return toB64Url(JSON.stringify({
    v: rules, s: seed, n: numHands, p: players.map(p => [p.name, p.moves]),
  }));
}

export function decodeChallenge(code) {
  const d = JSON.parse(fromB64Url(code));
  if (Number.isInteger(d.v) && d.v > LATEST_RULES) throw new NewerLinkError();
  if (!Number.isInteger(d.v) || !Object.hasOwn(RULES, d.v) || typeof d.s !== 'string' || !Number.isInteger(d.n) || d.n < 1 || d.n > 9) {
    throw new Error('Unrecognised challenge link');
  }
  const players = (Array.isArray(d.p) ? d.p : [])
    .filter(x => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string')
    .map(([name, moves]) => ({ name: name.slice(0, 24), moves }));
  return { seed: d.s, numHands: d.n, rules: d.v, players };
}

// Re-play every player's moves; attaches verified results (or marks invalid).
export function verifyPlayers(seed, numHands, rules, players) {
  return players.map(p => {
    try {
      const r = replay(seed, numHands, p.moves, rules);
      return { ...p, valid: true, results: r.results, total: r.total };
    } catch {
      return { ...p, valid: false, results: [], total: -Infinity };
    }
  });
}

export const samePlayer = (a, b) => a.name === b.name && a.moves === b.moves;

// Add a player unless they're already listed. Two people can share a name, or
// play a deck identically, so only a match on both counts as the same entry.
export const mergePlayers = (list, entry) => [...list.filter(p => !samePlayer(p, entry)), entry];

export function challengeUrl(data) {
  const base = location.href.split('#')[0];
  return `${base}#c=${encodeChallenge(data)}`;
}
