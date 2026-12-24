// Does taking luck out make the better player win more often? Plays duels
// between two simulated players and compares raw with luck-adjusted scores.
//   node tools/measure-luck.js [duels] [greedy|steady] [seed prefix] [rules]
import { DEFAULT_RULES } from '../js/engine.js';
import { matchLuck } from '../js/luck.js';
import { playMatch, steady, greedy } from './players.js';

const duels = Number(process.argv[2] ?? 500);
const weaker = process.argv[3] === 'greedy' ? greedy : steady(0.35);
const prefix = process.argv[4] ?? 'm';
const rules = Number(process.argv[5] ?? DEFAULT_RULES);
const wins = { raw: 0, adjusted: 0 }, margins = { raw: [], adjusted: [] }, lucks = [];
for (let i = 0; i < duels; i++) {
  const seed = prefix + i;
  const [a, b] = [steady(), weaker].map((p, k) => {
    const m = playMatch(seed, 3, p, `${k}${seed}`, rules);
    const luck = matchLuck(seed, m.moveLog, m.rules);
    lucks.push(luck);
    return { raw: m.total, adjusted: m.total - luck };
  });
  for (const k of ['raw', 'adjusted']) {
    margins[k].push(a[k] - b[k]);
    if (a[k] > b[k]) wins[k]++;
  }
}
const mean = xs => xs.reduce((a, x) => a + x, 0) / xs.length;
const sd = xs => Math.sqrt(mean(xs.map(x => (x - mean(xs)) ** 2)));
for (const k of ['raw', 'adjusted']) {
  console.log(`${k.padEnd(9)} better player ahead ${(100 * wins[k] / duels).toFixed(1)}%  margin ${mean(margins[k]).toFixed(1)} ± ${sd(margins[k]).toFixed(1)}`);
}
console.log(`average luck ${mean(lucks).toFixed(2)} (should be near 0; standard error ${(sd(lucks) / Math.sqrt(lucks.length)).toFixed(2)}), sd ${sd(lucks).toFixed(1)}`);
