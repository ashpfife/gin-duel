// How much of a score was luck?
//
// After every stock draw we know what the drawer held and which cards were
// left. Comparing the card they got with the average of the cards they could
// have got gives that draw's luck, and summing over the hand gives the total.
// Each draw's luck averages out to zero by construction, so taking it off a
// score removes noise without favouring anyone, however rough valueOf() is.
import { replayHand } from './engine.js';
import { deadwoodOf } from './melds.js';

// What the drawer's position is worth to the player, in points: a linear fit
// over simulated hands (tools/fit-luck.js). `mine` is the lowest deadwood the
// drawer can reach by discarding, `theirs` the opponent's deadwood.
export function features(mine, theirs, stockLeft) {
  const early = stockLeft / 31;
  const canKnock = mine <= 10 ? 1 : 0;
  return [
    1, mine, theirs, mine === 0 ? 1 : 0, canKnock, canKnock * (10 - mine), canKnock * theirs,
    mine * mine / 50, theirs * theirs / 50, mine * theirs / 50, early, early * mine, early * theirs,
  ];
}

const WEIGHTS = {
  player: [-6.899, -0.447, 0.369, 26.284, -5.661, 0.601, 0.459, 0.389, -0.246, 0.016, 7.772, -0.669, 0.47],
  bot: [-4.135, 0.427, -0.47, -27.393, 9.064, -0.405, -0.483, -0.23, 0.438, -0.106, 8.918, 0.488, -0.661],
};

const valueOf = (who, mine, theirs, stockLeft) =>
  features(mine, theirs, stockLeft).reduce((sum, f, i) => sum + f * WEIGHTS[who][i], 0);

export const lowestReach = cards => Math.min(...cards.map(c => deadwoodOf(cards.filter(x => x !== c))));

// Points of luck in one finished hand (positive = the cards helped the player).
export function handLuck(seed, index, moves, rules) {
  let luck = 0, before = null;
  replayHand(seed, index, moves, rules, h => {
    const who = h.turn;
    if (h.phase === 'draw') {
      before = { hand: h.hands[who].slice(), stock: h.stock.slice() };
    } else if (h.phase === 'discard' && h.takenFromDiscard === null) {
      const theirs = deadwoodOf(h.hands[who === 'player' ? 'bot' : 'player']);
      const worth = card => valueOf(who, lowestReach([...before.hand, card]), theirs, h.stockLeft);
      const average = before.stock.reduce((sum, c) => sum + worth(c), 0) / before.stock.length;
      luck += worth(h.lastDrawn) - average;
    }
  });
  return luck;
}

export const matchLuck = (seed, moveLog, rules) =>
  moveLog.split('_').reduce((sum, moves, i) => sum + handLuck(seed, i, moves, rules), 0);
