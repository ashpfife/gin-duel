// Records games for every rules version that has none yet, so tests can prove
// its rules never change. It never overwrites a recording.
import { existsSync, writeFileSync } from 'node:fs';
import { RULES } from '../js/engine.js';
import { greedy, playAs, playMatch, steady } from './players.js';

const players = [steady(), greedy, steady(0.35), steady(0.8)];
for (const rules of Object.keys(RULES).map(Number)) {
  const file = new URL(`../test/golden/rules-${rules}.json`, import.meta.url);
  if (existsSync(file)) continue;
  const record = m => JSON.stringify([m.seed, m.moveLog, m.results.map(r => r.playerScore)]);
  const games = Array.from({ length: 160 }, (_, g) =>
    record(playMatch(`golden${g}`, 3, players[g % 4], `gp${g}`, rules)));
  // Big gins are rare, so go looking for a few by each side.
  const wanted = RULES[rules].bigGin ? { player: 3, bot: 3 } : {};
  for (let g = 0; wanted.player > 0 || wanted.bot > 0; g++) {
    const m = playMatch(`goldenbig${g}`, 1, playAs(RULES[rules].bot), '', rules);
    if (m.results[0].type === 'bigGin' && wanted[m.results[0].winner]-- > 0) games.push(record(m));
  }
  writeFileSync(file, `[\n${games.join(',\n')}\n]\n`, { flag: 'wx' });
  console.log(`Recorded ${games.length} games for rules ${rules}`);
}
