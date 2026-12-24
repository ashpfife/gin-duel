// Records games under the latest rules, so tests can prove those rules never
// change. Run once when adding a rules version; it won't overwrite a recording.
import { writeFileSync } from 'node:fs';
import { LATEST_RULES } from '../js/engine.js';
import { greedy, playMatch, steady } from './players.js';

const players = [steady(), greedy, steady(0.35), steady(0.8)];
const games = Array.from({ length: 160 }, (_, g) => {
  const m = playMatch(`golden${g}`, 3, players[g % 4], `gp${g}`, LATEST_RULES);
  return JSON.stringify([m.seed, m.moveLog, m.results.map(r => r.playerScore)]);
});
const file = new URL(`../test/golden/rules-${LATEST_RULES}.json`, import.meta.url);
writeFileSync(file, `[\n${games.join(',\n')}\n]\n`, { flag: 'wx' });
console.log(`Recorded ${games.length} games in ${file.pathname}`);
