// Frozen rules-1 lay-off scoring, kept only so old challenge links keep the
// score they were shared with. It is greedy: each card goes on the first meld
// that fits, which very occasionally leaves the defender with too much
// deadwood. Rules 2 uses the exact version in melds.js. Do not "fix" this.
import { rank, suit, sumValues } from './cards.js';
import { candidateMelds } from './melds.js';

function allArrangements(cards, limit = 20000) {
  const melds = candidateMelds(cards);
  const out = [];
  function rec(remaining, chosen, dead) {
    if (out.length >= limit) return;
    if (remaining.length === 0) {
      out.push({ melds: chosen.map(m => m.slice()), deadwoodCards: dead.slice() });
      return;
    }
    const [c, ...rest] = remaining;
    rec(rest, chosen, [...dead, c]);
    for (const m of melds) {
      if (m.includes(c) && m.every(x => remaining.includes(x))) {
        rec(remaining.filter(x => !m.includes(x)), [...chosen, m], dead);
      }
    }
  }
  rec(cards.slice(), [], []);
  return out;
}

const isSetMeld = m => m.every(c => rank(c) === rank(m[0]));

function fits(card, meld) {
  if (isSetMeld(meld)) return meld.length < 4 && rank(card) === rank(meld[0]);
  if (suit(card) !== suit(meld[0])) return false;
  const ranks = meld.map(rank);
  return rank(card) === Math.min(...ranks) - 1 || rank(card) === Math.max(...ranks) + 1;
}

function layOff(deadwoodCards, knockerMelds) {
  const melds = knockerMelds.map(m => m.slice());
  let remaining = deadwoodCards.slice();
  const laid = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const c of remaining.slice()) {
      const target = melds.find(m => fits(c, m));
      if (target) {
        target.push(c);
        laid.push(c);
        remaining = remaining.filter(x => x !== c);
        changed = true;
      }
    }
  }
  return { remaining, laid };
}

export function greedyDefense(defenderCards, knockerMelds) {
  let best = null;
  for (const arr of allArrangements(defenderCards)) {
    const lo = layOff(arr.deadwoodCards, knockerMelds);
    const dw = sumValues(lo.remaining);
    if (!best || dw < best.deadwood) {
      best = { deadwood: dw, melds: arr.melds, laid: lo.laid, deadwoodCards: lo.remaining };
    }
  }
  return best;
}
