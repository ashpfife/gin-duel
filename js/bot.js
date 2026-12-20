// The bots. Each level is fully deterministic: the easy bot's "mistakes" come
// from a PRNG seeded by the deck, so the same player moves on the same deck
// always produce the same game. Bots only use information a human opponent
// would have: their own hand, the discard pile, the cards the opponent picked
// up from the discard pile, and what the opponent threw away.
import { rank, suit, value } from './cards.js';
import { analyze } from './melds.js';

export const LEVELS = ['easy', 'medium', 'hard'];
// 'classic' is the original v1 bot (medium that also avoids feeding the
// opponent). It is only used to re-play links made before levels existed.
export const normalizeLevel = l => (LEVELS.includes(l) || l === 'classic' ? l : 'medium');

// ctx = { discardPile, oppPicked, oppDiscarded, stockLeft, turns }

// ---------------------------------------------------------------- shared
function deadCards(ctx) {
  return new Set([...ctx.discardPile, ...ctx.oppPicked]);
}

// Cards this bot can't see: not in its hand, not in the pile, not known to be in the opponent's hand.
function unseenSet(hand, ctx) {
  const s = new Set();
  const known = new Set([...hand, ...ctx.discardPile, ...ctx.oppPicked]);
  for (let c = 0; c < 52; c++) if (!known.has(c)) s.add(c);
  return s;
}

// How promising the leftover deadwood is: live pairs and near-runs.
function potential(deadwood, ctx) {
  const dead = deadCards(ctx);
  const live = cards => cards.some(c => c >= 0 && c < 52 && !dead.has(c));
  let score = 0;
  for (let i = 0; i < deadwood.length; i++) {
    for (let j = i + 1; j < deadwood.length; j++) {
      const a = deadwood[i], b = deadwood[j];
      if (rank(a) === rank(b)) {
        const others = [0, 1, 2, 3].map(s => s * 13 + rank(a)).filter(c => c !== a && c !== b);
        if (live(others)) score += 1;
      } else if (suit(a) === suit(b)) {
        const lo = Math.min(rank(a), rank(b)), hi = Math.max(rank(a), rank(b));
        const base = suit(a) * 13;
        if (hi - lo === 1) {
          const ends = [lo - 1, hi + 1].filter(r => r >= 0 && r <= 12).map(r => base + r);
          if (live(ends)) score += 1;
        } else if (hi - lo === 2) {
          if (live([base + lo + 1])) score += 0.5;
        }
      }
    }
  }
  return score;
}

// Would discarding `c` likely help the opponent?
function danger(c, ctx) {
  let d = 0;
  for (const p of ctx.oppPicked) {
    if (rank(p) === rank(c)) d += 2;
    else if (suit(p) === suit(c) && Math.abs(rank(p) - rank(c)) <= 2) d += 1.5;
  }
  for (const p of ctx.oppDiscarded) {
    if (rank(p) === rank(c)) d -= 0.5;
  }
  return d;
}

export function knockThreshold(stockLeft) {
  if (stockLeft > 20) return 10;
  if (stockLeft > 10) return 7;
  return 4;
}

const evaluate = (hand, forbidden) =>
  hand.filter(c => c !== forbidden).map(c => ({ c, a: analyze(hand.filter(x => x !== c)) }));

// Highest card first, then by card id: a stable deterministic tie-break.
const higherFirst = (x, y) => value(y.c) - value(x.c) || y.c - x.c;

// ---------------------------------------------------------------- easy
// Plays its own hand and nothing else: rarely takes the discard, throws its
// highest loose card (or sometimes a random one) and knocks the moment it can.
function easyDraw(hand, ctx, rng) {
  const top = ctx.discardPile.at(-1);
  if (top === undefined) return 'stock';
  const withTop = analyze([...hand, top]);
  const makesMeld = !withTop.deadwoodCards.includes(top);
  return makesMeld && rng() < 0.6 ? 'discard' : 'stock';
}

function easyDiscard(hand, forbidden, ctx, rng) {
  const evals = evaluate(hand, forbidden);
  const minDw = Math.min(...evals.map(e => e.a.deadwood));
  if (minDw <= 10) {
    const pick = evals.filter(e => e.a.deadwood === minDw).sort(higherFirst)[0];
    return { card: pick.c, knock: true };
  }
  const loose = analyze(hand).deadwoodCards.filter(c => c !== forbidden);
  const pool = loose.length ? loose : hand.filter(c => c !== forbidden);
  if (rng() < 0.35) {
    const sorted = pool.slice().sort((a, b) => a - b);
    return { card: sorted[Math.floor(rng() * sorted.length)], knock: false };
  }
  const card = pool.slice().sort((a, b) => value(b) - value(a) || b - a)[0];
  return { card, knock: false };
}

// ---------------------------------------------------------------- medium
function mediumDraw(hand, ctx) {
  const top = ctx.discardPile.at(-1);
  if (top === undefined) return 'stock';
  const current = analyze(hand).deadwood;
  const withTop = [...hand, top];
  let bestDw = Infinity, topUsed = false;
  for (const c of hand) {
    const a = analyze(withTop.filter(x => x !== c));
    if (a.deadwood < bestDw) {
      bestDw = a.deadwood;
      topUsed = !a.deadwoodCards.includes(top);
    }
  }
  if (bestDw >= current) return 'stock';
  if (topUsed) return 'discard';
  if (bestDw <= knockThreshold(ctx.stockLeft)) return 'discard';
  return 'stock';
}

function mediumDiscard(hand, forbidden, ctx, readOpponent = false) {
  const evals = evaluate(hand, forbidden);
  const minDw = Math.min(...evals.map(e => e.a.deadwood));
  if (minDw <= knockThreshold(ctx.stockLeft)) {
    const pick = evals.filter(e => e.a.deadwood === minDw).sort(higherFirst)[0];
    return { card: pick.c, knock: true };
  }
  let best = null;
  for (const e of evals) {
    const score = e.a.deadwood - 2.5 * potential(e.a.deadwoodCards, ctx) + (readOpponent ? danger(e.c, ctx) : 0);
    if (!best || score < best.score - 1e-9 ||
      (Math.abs(score - best.score) < 1e-9 && higherFirst(e, best) < 0)) {
      best = { c: e.c, score };
    }
  }
  return { card: best.c, knock: false };
}

// ---------------------------------------------------------------- hard
// One-ply lookahead: for each possible discard it averages, over every card
// it hasn't seen, the best deadwood it could reach after drawing that card.
// It also reads the opponent's pick-ups and discards, and weighs knocking now
// against the risk of an undercut.

// Does card u combine with anything in `hand` (same rank, or same suit within 2)?
function interacts(u, hand) {
  for (const c of hand) {
    if (rank(c) === rank(u)) return true;
    if (suit(c) === suit(u) && Math.abs(rank(c) - rank(u)) <= 2) return true;
  }
  return false;
}

// Best deadwood reachable from an 11-card hand by discarding one card.
function bestAfterDiscard(hand11) {
  let best = Infinity;
  for (const d of hand11) {
    const dw = analyze(hand11.filter(x => x !== d)).deadwood;
    if (dw < best) best = dw;
  }
  return best;
}

// Expected deadwood of a 10-card hand after one more draw (and best discard).
function expectedAfterDraw(hand10, unseen) {
  const a = analyze(hand10);
  const maxDead = a.deadwoodCards.reduce((m, c) => Math.max(m, value(c)), 0);
  let total = 0, n = 0;
  for (const u of unseen) {
    n++;
    if (!interacts(u, hand10)) {
      // u can only replace our highest loose card.
      total += a.deadwood - Math.max(0, maxDead - value(u));
    } else {
      total += bestAfterDiscard([...hand10, u]);
    }
  }
  return n ? total / n : a.deadwood;
}

function hardDanger(c, ctx) {
  let d = 0;
  for (const p of ctx.oppPicked) {
    if (rank(p) === rank(c)) d += 3;
    else if (suit(p) === suit(c) && Math.abs(rank(p) - rank(c)) <= 2) d += 2.5;
  }
  for (const p of ctx.oppDiscarded) {
    if (rank(p) === rank(c)) d -= 1;
    else if (suit(p) === suit(c) && Math.abs(rank(p) - rank(c)) === 1) d -= 0.5;
  }
  const late = ctx.stockLeft < 14 ? 1.6 : 1;
  return d * late;
}

function hardBest(hand, forbidden, ctx) {
  const unseen = unseenSet(hand, ctx);
  const evals = evaluate(hand, forbidden);
  const minDw = Math.min(...evals.map(e => e.a.deadwood));
  let best = null;
  for (const e of evals) {
    if (e.a.deadwood > minDw + 15) continue; // never worth breaking a good meld for
    const rest = hand.filter(x => x !== e.c);
    // Half "expected deadwood after the next draw", half "deadwood now",
    // plus credit for live pairs/near-runs and a penalty for feeding the opponent.
    const score = 0.5 * expectedAfterDraw(rest, unseen) + 0.5 * e.a.deadwood
      - 2.5 * potential(e.a.deadwoodCards, ctx) + 0.6 * hardDanger(e.c, ctx);
    if (!best || score < best.score - 1e-9 ||
      (Math.abs(score - best.score) < 1e-9 && higherFirst(e, best) < 0)) {
      best = { ...e, score, unseen };
    }
  }
  return best;
}

const KNOCK_SAMPLES = 24;
const KNOCK_MIN_EV = 3;

// Deadwood worth grabbing the discard for (it would let us knock).
function hardKnockLine(ctx) {
  const caution = Math.min(2, Math.max(0, ctx.oppPicked.length - 1));
  if (ctx.stockLeft > 22) return 10 - caution;
  if (ctx.stockLeft > 14) return 8 - caution;
  if (ctx.stockLeft > 8) return 5 - caution;
  return 2;
}

function hardDraw(hand, ctx) {
  const top = ctx.discardPile.at(-1);
  if (top === undefined) return 'stock';
  const withTop = [...hand, top];
  const minWithTop = Math.min(...evaluate(withTop, top).map(e => e.a.deadwood));
  if (minWithTop <= hardKnockLine(ctx)) return 'discard';
  const unseen = unseenSet(hand, ctx);
  const stockExpect = expectedAfterDraw(hand, unseen);
  return minWithTop < stockExpect - 1 ? 'discard' : 'stock';
}

// Monte Carlo estimate of what knocking with `myHand` would score. Opponent
// hands are sampled from unseen cards (plus the cards we saw them pick up)
// and "improved" as if they had kept the best cards from their draws so far.
function knockValue(myHand, myMelds, myDw, ctx, rng) {
  const unseen = [...unseenSet(myHand, ctx)].filter(c => c !== ctx.discardPile.at(-1));
  const known = ctx.oppPicked.slice();
  const draws = Math.min(8, Math.floor(ctx.turns / 2));
  let total = 0;
  for (let s = 0; s < KNOCK_SAMPLES; s++) {
    const pool = unseen.slice();
    const take = () => pool.splice(Math.floor(rng() * pool.length), 1)[0];
    let opp = [...known];
    while (opp.length < 10 && pool.length) opp.push(take());
    for (let k = 0; k < draws && pool.length; k++) {
      const h11 = [...opp, take()];
      let best = null;
      for (const d of h11) {
        const dw = analyze(h11.filter(x => x !== d)).deadwood;
        if (!best || dw < best.dw) best = { d, dw };
      }
      opp = h11.filter(x => x !== best.d);
    }
    const oa = analyze(opp);
    // Rough lay-off: loose cards that fit our melds don't count.
    const fitsAny = c => myMelds.some(m => {
      const set = m.every(x => rank(x) === rank(m[0]));
      if (set) return m.length < 4 && rank(c) === rank(m[0]);
      if (suit(c) !== suit(m[0])) return false;
      const rs = m.map(rank);
      return rank(c) === Math.min(...rs) - 1 || rank(c) === Math.max(...rs) + 1;
    });
    const oppDw = oa.deadwoodCards.filter(c => !fitsAny(c)).reduce((a, c) => a + value(c), 0);
    total += oppDw > myDw ? oppDw - myDw : -(25 + myDw - oppDw);
  }
  return total / KNOCK_SAMPLES;
}

function hardDiscard(hand, forbidden, ctx, rng) {
  const evals = evaluate(hand, forbidden);
  const minDw = Math.min(...evals.map(e => e.a.deadwood));
  if (minDw === 0) {
    return { card: evals.filter(e => e.a.deadwood === 0).sort(higherFirst)[0].c, knock: true };
  }
  if (minDw <= 10) {
    // Of the discards that allow a knock, throw the safest one.
    const pick = evals.filter(e => e.a.deadwood === minDw)
      .sort((x, y) => hardDanger(x.c, ctx) - hardDanger(y.c, ctx) || higherFirst(x, y))[0];
    const rest = hand.filter(x => x !== pick.c);
    if (knockValue(rest, pick.a.melds, minDw, ctx, rng) > KNOCK_MIN_EV) return { card: pick.c, knock: true };
  }
  return { card: hardBest(hand, forbidden, ctx).c, knock: false };
}

// ---------------------------------------------------------------- API
export function chooseDraw(hand, ctx, level = 'medium', rng = Math.random) {
  if (level === 'easy') return easyDraw(hand, ctx, rng);
  if (level === 'hard') return hardDraw(hand, ctx);
  return mediumDraw(hand, ctx);
}

// Returns { card, knock } for an 11-card hand.
export function chooseDiscard(hand, forbidden, ctx, level = 'medium', rng = Math.random) {
  if (level === 'easy') return easyDiscard(hand, forbidden, ctx, rng);
  if (level === 'hard') return hardDiscard(hand, forbidden, ctx, rng);
  return mediumDiscard(hand, forbidden, ctx, level === 'classic');
}
