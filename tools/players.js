// Simulated players, for tests and tools. Each takes one turn for the player.
import * as bot from '../js/bot.js';
import { Match } from '../js/engine.js';
import { rngFromSeed } from '../js/rng.js';

// What the player can see, in the shape the bot's strategy expects.
function seenByPlayer(h) {
  const byBot = h.events.filter(e => e.who === 'bot');
  return {
    discardPile: h.discardPile,
    playerPicked: byBot.filter(e => e.source === 'discard').map(e => e.card).filter(c => h.hands.bot.includes(c)),
    playerDiscarded: byBot.filter(e => e.type === 'discard').map(e => e.card),
    stockLeft: h.stockLeft,
  };
}

const byDeadwood = h => h.hands.player.filter(c => h.canDiscard(c))
  .map(card => ({ card, deadwood: h.deadwoodAfterDiscard(card) }))
  .sort((a, b) => a.deadwood - b.deadwood);

// Plays exactly as one of the bots would.
export const playAs = strategy => h => {
  h.draw(strategy.chooseDraw(h.hands.player, seenByPlayer(h)));
  if (h.canBigGin()) return h.bigGin();
  const { card, knock } = strategy.chooseDiscard(h.hands.player, h.takenFromDiscard, seenByPlayer(h));
  h.discard(card, knock);
};

// Plays the original bot's strategy, but with probability `slip` throws a so-so card.
export const steady = (slip = 0) => (h, rng) => {
  h.draw(bot.chooseDraw(h.hands.player, seenByPlayer(h)));
  if (h.canBigGin()) return h.bigGin();
  const { card, knock } = bot.chooseDiscard(h.hands.player, h.takenFromDiscard, seenByPlayer(h));
  if (knock || rng() >= slip) return h.discard(card, knock);
  const others = byDeadwood(h).filter(o => o.card !== card).slice(0, 3);
  return h.discard(others[Math.floor(rng() * others.length)].card);
};

// Always draws from the stock, keeps the least deadwood, knocks as soon as possible.
export const greedy = h => {
  h.draw('stock');
  if (h.canBigGin()) return h.bigGin();
  const { card, deadwood } = byDeadwood(h)[0];
  h.discard(card, deadwood <= 10);
};

export function playMatch(seed, numHands, player, rngSeed, rules) {
  const rng = rngFromSeed(rngSeed);
  const match = new Match(seed, numHands, rules);
  while (!match.over) {
    const h = match.hand;
    while (h.phase !== 'over') if (h.turn === 'bot') h.botTurn(); else player(h, rng);
    match.recordHand();
  }
  return match;
}
