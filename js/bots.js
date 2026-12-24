// The bots at each skill level. Like the original (bot.js), they see only what
// a human opponent would, and the same position always gets the same move.
//
// Replays must agree on every browser, so stick to + - * / here: Math.pow,
// Math.exp and friends may round differently from one browser to the next.
//
// FROZEN once released: see RULES in engine.js.
import { rank, suit, value } from './cards.js';
import { analyze, deadwoodOf } from './melds.js';

// What sets the levels apart. These weights were tuned and compared by
// simulation (tools/measure-bots.js), not from records of real players.
//   hope       how much an unfinished meld is worth, relative to its odds
//   patience   how many draws ahead it plans for
//   countsOuts whether it notices that the cards it needs are already gone
//   caution    how much it avoids throwing cards near ones the player took
//   secrecy    how much it avoids throwing cards that could fit any hand
//   speculate  how much better its hand must look to take a discard that
//              doesn't complete a meld (null: never)
//   knock      most deadwood it knocks with, by stock left: >20, >14, >8, fewer
//   respect    how much lower it goes per discard the player has kept
//   ginHunt    chance of gin on the next draw that makes it hold off knocking
//   wobble     size of its misjudgements, in points of deadwood
export const SKILLS = {
  // Collects pairs, grabs hopeful discards, doesn't watch what you're doing.
  beginner: {
    hope: 1, patience: 7, countsOuts: false, caution: 0, secrecy: 0, speculate: 1,
    knock: [10, 10, 10, 10], respect: 0, ginHunt: Infinity, wobble: 12,
  },
  // Counts cards and notices what you take, but knocks as soon as it can.
  regular: {
    hope: 0.6, patience: 4, countsOuts: true, caution: 0.5, secrecy: 0, speculate: 6,
    knock: [10, 10, 10, 10], respect: 0, ginHunt: Infinity, wobble: 5,
  },
  // Plays the odds, guards its discards, and waits for gin when it's close.
  expert: {
    hope: 0.6, patience: 3, countsOuts: true, caution: 1, secrecy: 0.3, speculate: null,
    knock: [10, 8, 6, 5], respect: 1, ginHunt: 0.05, wobble: 0,
  },
};

// Draws the bot can still expect after this discard.
const drawsLeft = stockLeft => Math.max(0, Math.floor(stockLeft / 2) - 1);

// A repeatable "random" number from 0 to 1 for this card in this position.
function whim(card, hand, stockLeft) {
  let h = 2166136261 ^ stockLeft;
  for (const c of [...hand].sort((a, b) => a - b)) h = Math.imul(h ^ c, 16777619);
  h = Math.imul(h ^ (card + 101), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function makeBot(skill) {
  // Points the unfinished melds in `cards` can be expected to save.
  function prospects(cards, gone, stockLeft) {
    const turns = Math.min(drawsLeft(stockLeft), skill.patience);
    if (!turns) return 0;
    const unseen = 52 - 10 - (skill.countsOuts ? gone.size : 0);
    const isLive = c => !skill.countsOuts || !gone.has(c);
    let total = 0;
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        const a = cards[i], b = cards[j];
        let outs = 0;
        if (rank(a) === rank(b)) {
          for (let c = rank(a); c < 52; c += 13) if (c !== a && c !== b && isLive(c)) outs++;
        } else if (suit(a) === suit(b)) {
          const low = Math.min(a, b), high = Math.max(a, b);
          if (high - low === 1) {
            if (rank(low) > 0 && isLive(low - 1)) outs++;
            if (rank(high) < 12 && isLive(high + 1)) outs++;
          } else if (high - low === 2 && isLive(low + 1)) outs++;
        }
        if (!outs) continue;
        let miss = 1;
        for (let t = 0; t < turns; t++) miss *= 1 - outs / unseen;
        total += (1 - miss) * (value(a) + value(b));
      }
    }
    return skill.hope * total;
  }

  // How much throwing `c` is likely to help the player.
  function danger(c, hand, gone, seen) {
    let d = 0;
    for (const p of seen.playerPicked) {
      if (rank(p) === rank(c)) d += 2 * skill.caution;
      else if (suit(p) === suit(c) && Math.abs(rank(p) - rank(c)) <= 2) d += 1.5 * skill.caution;
    }
    if (!skill.secrecy) return d;
    const free = x => !gone.has(x) && !hand.includes(x);
    let melds = 0; // ways this card could sit in a meld in the player's hand
    let mates = 0;
    for (let x = rank(c); x < 52; x += 13) if (x !== c && free(x)) mates++;
    melds += mates === 3 ? 3 : mates === 2 ? 1 : 0;
    const has = step => rank(c) + step >= 0 && rank(c) + step <= 12 && free(c + step);
    if (has(-2) && has(-1)) melds++;
    if (has(-1) && has(1)) melds++;
    if (has(1) && has(2)) melds++;
    return d + skill.secrecy * melds;
  }

  const goneCards = seen => new Set([...seen.discardPile, ...seen.playerPicked]);

  function knockLimit(seen) {
    if (seen.stockLeft <= 2) return 10; // last chance to score
    const [early, middle, late, end] = skill.knock;
    const limit = seen.stockLeft > 20 ? early : seen.stockLeft > 14 ? middle : seen.stockLeft > 8 ? late : end;
    return limit - skill.respect * seen.playerPicked.length;
  }

  // Lower is better: what the ten cards in `hand` will probably cost.
  function outlook(hand, gone, stockLeft) {
    const { deadwood, deadwoodCards } = analyze(hand);
    return deadwood - prospects(deadwoodCards, gone, stockLeft);
  }

  // The chance that the next stock card gives gin.
  function ginChance(rest, hand, gone) {
    let gins = 0, unseen = 0;
    for (let x = 0; x < 52; x++) {
      if (gone.has(x) || hand.includes(x)) continue;
      unseen++;
      const next = [...rest, x];
      if (next.some(c => deadwoodOf(next.filter(y => y !== c)) === 0)) gins++;
    }
    return gins / unseen;
  }

  return {
    // Returns 'stock' or 'discard'.
    chooseDraw(hand, seen) {
      const top = seen.discardPile[seen.discardPile.length - 1];
      if (top === undefined) return 'stock';
      const now = deadwoodOf(hand);
      let best = null;
      for (const c of hand) {
        const swapped = [...hand.filter(x => x !== c), top];
        const deadwood = deadwoodOf(swapped);
        if (!best || deadwood < best.deadwood) best = { deadwood, swapped };
      }
      if (best.deadwood < now) {
        if (!analyze(best.swapped).deadwoodCards.includes(top)) return 'discard'; // completes a meld
        if (best.deadwood <= Math.min(10, knockLimit(seen))) return 'discard'; // lets it knock now
      }
      if (skill.speculate === null || !drawsLeft(seen.stockLeft)) return 'stock';
      const gone = goneCards(seen);
      const before = outlook(hand, gone, seen.stockLeft);
      const after = Math.min(...hand.map(c =>
        outlook([...hand.filter(x => x !== c), top], gone, seen.stockLeft)));
      return after < before - skill.speculate ? 'discard' : 'stock';
    },

    // Returns { card, knock } for an 11-card hand.
    chooseDiscard(hand, forbidden, seen) {
      const options = hand.filter(c => c !== forbidden).map(c => {
        const rest = hand.filter(x => x !== c);
        return { c, rest, deadwood: deadwoodOf(rest) };
      });
      // Least deadwood, throwing the biggest card if there's a choice.
      const lightest = options.reduce((a, b) => (b.deadwood < a.deadwood ||
        (b.deadwood === a.deadwood && (value(b.c) - value(a.c) || b.c - a.c) > 0) ? b : a));
      const gone = goneCards(seen);
      if (lightest.deadwood === 0 || lightest.deadwood <= Math.min(10, knockLimit(seen))) {
        const wait = lightest.deadwood > 0 && skill.ginHunt < 1 && drawsLeft(seen.stockLeft) > 0 &&
          ginChance(lightest.rest, hand, gone) >= skill.ginHunt;
        if (!wait) return { card: lightest.c, knock: true };
      }
      // No more draws to come: just get rid of the most deadwood.
      if (!drawsLeft(seen.stockLeft)) return { card: lightest.c, knock: false };

      let best = null;
      for (const o of options) {
        const cost = o.deadwood - prospects(analyze(o.rest).deadwoodCards, gone, seen.stockLeft) +
          danger(o.c, hand, gone, seen) + skill.wobble * whim(o.c, hand, seen.stockLeft);
        if (!best || cost < best.cost - 1e-9 ||
          (cost < best.cost + 1e-9 && (value(o.c) - value(best.c) || o.c - best.c) > 0)) best = { c: o.c, cost };
      }
      return { card: best.c, knock: false };
    },
  };
}
