// Fits WEIGHTS for js/luck.js by least squares over simulated hands.
//   node tools/fit-luck.js [matches]
import { replayHand } from '../js/engine.js';
import { deadwoodOf } from '../js/melds.js';
import { features, lowestReach } from '../js/luck.js';
import { playMatch, steady } from './players.js';

const matches = Number(process.argv[2] ?? 4000);
const size = features(0, 0, 0).length;
const sums = {};
for (const who of ['player', 'bot']) sums[who] = Array.from({ length: size }, () => new Array(size + 1).fill(0));

for (let g = 0; g < matches; g++) {
  const seed = `fit${g}`;
  const match = playMatch(seed, 2, steady(g % 2 ? 0.35 : 0), seed);
  match.handMoves.forEach((moves, i) => {
    const score = match.results[i].playerScore;
    replayHand(seed, i, moves, match.rules, h => {
      if (h.phase !== 'discard' || h.takenFromDiscard !== null) return;
      const f = features(lowestReach(h.hands[h.turn]), deadwoodOf(h.hands[h.turn === 'player' ? 'bot' : 'player']), h.stockLeft);
      const m = sums[h.turn];
      for (let a = 0; a < size; a++) {
        for (let b = 0; b < size; b++) m[a][b] += f[a] * f[b];
        m[a][size] += f[a] * score;
      }
    });
  });
}

// Gauss-Jordan with partial pivoting (and a touch of ridge).
function solve(m) {
  for (let i = 0; i < size; i++) m[i][i] += 1;
  for (let i = 0; i < size; i++) {
    let p = i;
    for (let j = i; j < size; j++) if (Math.abs(m[j][i]) > Math.abs(m[p][i])) p = j;
    [m[i], m[p]] = [m[p], m[i]];
    for (let j = 0; j < size; j++) {
      if (j === i) continue;
      const k = m[j][i] / m[i][i];
      for (let c = i; c <= size; c++) m[j][c] -= k * m[i][c];
    }
  }
  return m.map((row, i) => Number((row[size] / row[i]).toFixed(3)));
}

for (const who of ['player', 'bot']) console.log(`  ${who}: [${solve(sums[who]).join(', ')}],`);
