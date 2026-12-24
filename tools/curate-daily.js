// Picks a good deck for each day and prints one salt letter per day, for SALTS
// in js/daily.js.   node tools/curate-daily.js 2026-12-24 30
// Already published days must not change: only ever append to SALTS.
import { dailySeedWith } from '../js/daily.js';
import { LATEST_RULES } from '../js/engine.js';
import { solveHand } from '../js/solver.js';
import { playMatch, steady } from './players.js';

const [first, count] = [process.argv[2], Number(process.argv[3])];
const CANDIDATES = 'abcdefghijkl';
const HANDS = 3;
const MIN_BEST = 20; // the solver must find at least this much in every hand

const mean = xs => xs.reduce((a, x) => a + x, 0) / xs.length;

// How many points better careful players do than careless ones on this deck.
export function reward(seed, tag = 'curate', tries = 8) {
  const average = slip => mean(Array.from({ length: tries }, (_, i) =>
    playMatch(seed, HANDS, steady(slip), `${tag}${slip}${i}`, LATEST_RULES).total));
  return average(0.1) - average(0.7);
}

const winnable = seed => Array.from({ length: HANDS }, (_, i) => i)
  .every(i => solveHand(seed, i, LATEST_RULES, 8).score >= MIN_BEST);

if (import.meta.filename === process.argv[1]) {
  let salts = '';
  for (let d = 0; d < count; d++) {
    const day = new Date(Date.parse(`${first}T00:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
    const ranked = [...CANDIDATES].map(salt => ({ salt, reward: reward(dailySeedWith(day, salt)) }))
      .sort((a, b) => b.reward - a.reward);
    salts += (ranked.find(c => winnable(dailySeedWith(day, c.salt))) ?? ranked[0]).salt;
  }
  console.log(salts);
}
