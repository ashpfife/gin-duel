// How strong is each bot? Average points per hand each one wins from players
// who play like each of the others.   node tools/measure-bots.js [hands] [rules]
import { LEVELS, RULES } from '../js/engine.js';
import { playAs, playMatch } from './players.js';

const hands = Number(process.argv[2] ?? 1500);
const all = [1, ...Object.values(LEVELS)];
const bots = process.argv[3] ? [process.argv[3]] : all;
const name = rules => RULES[rules].level ?? 'original';
for (const rules of bots) {
  const row = all.map(p => {
    let points = 0;
    // Two hands each, so both sides start equally often.
    for (let g = 0; g < hands / 2; g++) points -= playMatch(`bots${g}`, 2, playAs(RULES[p].bot), '', Number(rules)).total;
    return `${name(p)} ${(points / hands).toFixed(1)}`;
  });
  console.log(`${name(rules).padEnd(9)} bot wins, per hand, from a player like: ${row.join(', ')}`);
}
