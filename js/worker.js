// Runs the solver off the main thread. Posts { index, score, moves } per hand.
import { solveHand } from './solver.js';

onmessage = ({ data: { seed, numHands, rules } }) => {
  for (let index = 0; index < numHands; index++) {
    postMessage({ index, ...solveHand(seed, index, rules) });
  }
};
