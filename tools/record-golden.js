// Records games for every rules version that has none yet, so tests can prove
// its rules never change. It never overwrites a recording.
import { existsSync, writeFileSync } from 'node:fs';
import { RULES } from '../js/engine.js';
import { greedy, playMatch, steady } from './players.js';

const players = [steady(), greedy, steady(0.35), steady(0.8)];
for (const rules of Object.keys(RULES).map(Number)) {
  const file = new URL(`../test/golden/rules-${rules}.json`, import.meta.url);
  if (existsSync(file)) continue;
  const games = Array.from({ length: 160 }, (_, g) => {
    const m = playMatch(`golden${g}`, 3, players[g % 4], `gp${g}`, rules);
    return JSON.stringify([m.seed, m.moveLog, m.results.map(r => r.playerScore)]);
  });
  writeFileSync(file, `[\n${games.join(',\n')}\n]\n`, { flag: 'wx' });
  console.log(`Recorded ${games.length} games for rules ${rules}`);
}
