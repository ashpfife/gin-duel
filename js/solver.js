// Finds the best line on a deck, knowing every hidden card. The bot is
// deterministic, so a hand is a one-player puzzle: a beam search over the
// player's moves, letting the bot answer each one. The result is a real move
// log that replay() accepts. It is the best line *found*, not a proven maximum.
import { Hand, KNOCK_LIMIT } from './engine.js';
import { deadwoodOf } from './melds.js';
import { sumValues } from './cards.js';

const LOOKAHEAD = 4;

// Higher is more promising. Low deadwood is good, a bot stuck with deadwood is
// good, and so are upcoming cards that will fit the hand.
function promise(h, deadwood) {
  const pile = h.pileFor('player');
  const soon = [...h.hands.player, ...pile.slice(-LOOKAHEAD)];
  if (!soon.includes(h.discardTop)) soon.push(h.discardTop);
  return 0.5 * (sumValues(soon) - deadwoodOf(soon)) - deadwood + 0.3 * deadwoodOf(h.hands.bot);
}

const sorted = cards => cards.slice().sort((a, b) => a - b).join();
const stateKey = h => `${sorted(h.hands.player)}|${sorted(h.hands.bot)}|${h.discardTop}|${h.stockLeft}`;

export function solveHand(seed, index, rules, width = 30) {
  let best = null;
  const finished = h => {
    if (!best || h.result.playerScore > best.score) best = { score: h.result.playerScore, moves: h.moves };
  };
  const start = new Hand(seed, index, rules).clone();
  if (start.turn === 'bot') start.botTurn();
  if (start.phase === 'over') finished(start);

  // Both sides can swap discards forever without touching the stock, so never
  // return to a position already searched.
  const seen = new Set();
  let beam = start.phase === 'over' ? [] : [start];
  while (beam.length) {
    const next = [];
    for (const state of beam) {
      for (const source of ['stock', 'discard']) {
        const drawn = state.clone();
        drawn.draw(source);
        if (drawn.canBigGin()) { // always beats going gin with the same cards
          drawn.bigGin();
          finished(drawn);
          continue;
        }
        for (const card of drawn.hands.player) {
          if (!drawn.canDiscard(card)) continue;
          const deadwood = drawn.deadwoodAfterDiscard(card);
          if (deadwood <= KNOCK_LIMIT) {
            const knocked = drawn.clone();
            knocked.discard(card, true);
            finished(knocked);
            if (deadwood === 0) continue;
          }
          const h = drawn.clone();
          h.discard(card);
          if (h.phase !== 'over') h.botTurn();
          if (h.phase === 'over') { finished(h); continue; }
          const key = stateKey(h);
          if (seen.has(key)) continue;
          seen.add(key);
          next.push({ h, promise: promise(h, deadwood) });
        }
      }
    }
    beam = next.sort((a, b) => b.promise - a.promise).slice(0, width).map(x => x.h);
  }
  return best;
}
