// Slow, obvious versions of the meld maths, to check the fast ones against.
import { rank, suit, value, sumValues } from '../js/cards.js';
import { candidateMelds } from '../js/melds.js';

// The original best-meld search. Its tie-breaks decide what the bot does.
export function slowAnalyze(cards) {
  const melds = candidateMelds(cards);
  const solve = left => {
    if (!left.length) return { deadwood: 0, melds: [] };
    const [c, ...rest] = left;
    const skip = solve(rest);
    let best = { deadwood: skip.deadwood + value(c), melds: skip.melds };
    for (const m of melds) {
      if (!m.includes(c) || !m.every(x => left.includes(x))) continue;
      const r = solve(left.filter(x => !m.includes(x)));
      if (r.deadwood < best.deadwood) best = { deadwood: r.deadwood, melds: [m, ...r.melds] };
    }
    return best;
  };
  const r = solve(cards);
  return { ...r, deadwoodCards: cards.filter(c => !r.melds.flat().includes(c)) };
}

function fits(c, meld) {
  if (meld.every(x => rank(x) === rank(meld[0]))) return meld.length < 4 && rank(c) === rank(meld[0]);
  const ranks = meld.map(rank);
  return suit(c) === suit(meld[0]) && (rank(c) === Math.min(...ranks) - 1 || rank(c) === Math.max(...ranks) + 1);
}

// Tries every arrangement and every order of laying cards off.
export function slowDefense(cards, knockerMelds) {
  const layOff = (dead, melds) => Math.min(sumValues(dead), ...dead.flatMap(c => melds.flatMap((m, i) =>
    (fits(c, m) ? [layOff(dead.filter(x => x !== c), melds.with(i, [...m, c]))] : []))));
  const melds = candidateMelds(cards);
  const arrange = (left, dead) => {
    if (!left.length) return layOff(dead, knockerMelds);
    const [c, ...rest] = left;
    return Math.min(arrange(rest, [...dead, c]), ...melds
      .filter(m => m.includes(c) && m.every(x => left.includes(x)))
      .map(m => arrange(left.filter(x => !m.includes(x)), dead)));
  };
  return arrange(cards, []);
}
