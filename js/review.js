// Looking back at finished hands: step-by-step replays, and where two players
// on the same deck first did something different.
import { replayHand } from './engine.js';
import { label } from './cards.js';

// { events, frames, result }. frames[i] is the table just before events[i];
// the last frame is the table when the hand ended.
export function reviewHand(seed, index, moves, rules) {
  const frames = [];
  const h = replayHand(seed, index, moves, rules, now => frames.push({
    player: now.hands.player.slice(),
    bot: now.hands.bot.slice(),
    discardTop: now.discardTop,
    discardCount: now.discardPile.length,
    stockLeft: now.stockLeft,
    lastDrawn: now.lastDrawn,
  }));
  return { events: h.events, frames, result: h.result };
}

const sameEvent = (a, b) => a.type === b.type && a.source === b.source && a.card === b.card && !a.knock === !b.knock;

// The first choice two reviewed hands differ on, or null if they are identical.
// The bot is deterministic, so it is always a choice the players made.
export function firstSplit(a, b) {
  const step = a.events.findIndex((e, i) => !b.events[i] || !sameEvent(e, b.events[i]));
  if (step < 0) return null;
  const turn = a.events.slice(0, step + 1).filter(e => e.who === 'player' && e.type === 'draw').length;
  return { step, turn, a: a.events[step], b: b.events[step] };
}

// "took the 7♥", "drew from the stock", "threw the K♣", "knocked, throwing the K♣"
export function describe(e) {
  if (e.type === 'bigGin') return 'went big gin';
  if (e.type === 'draw') return e.source === 'discard' ? `took the ${label(e.card)}` : 'drew from the stock';
  return e.knock ? `knocked, throwing the ${label(e.card)}` : `threw the ${label(e.card)}`;
}
