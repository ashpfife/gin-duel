// Meld finding, deadwood calculation and lay-offs.
//
// Everything is one problem: cover as many points as possible with disjoint
// groups of cards. Your own melds are groups; so is anything you can lay off.
import { rank, suit, value, sumValues } from './cards.js';

// Every set (3 or 4 of a rank) and run (3+ consecutive, same suit, ace low) in `cards`.
export function candidateMelds(cards) {
  const melds = [];
  const byRank = new Map();
  for (const c of cards) {
    if (!byRank.has(rank(c))) byRank.set(rank(c), []);
    byRank.get(rank(c)).push(c);
  }
  for (const group of byRank.values()) {
    if (group.length === 3) melds.push(group.slice());
    if (group.length === 4) {
      melds.push(group.slice());
      for (let skip = 0; skip < 4; skip++) melds.push(group.filter((_, j) => j !== skip));
    }
  }
  for (let s = 0; s < 4; s++) {
    const have = suitMask(cards, s);
    for (let start = 0; start < 13; start++) {
      for (let len = 1; have >> (start + len - 1) & 1; len++) {
        if (len >= 3) melds.push(Array.from({ length: len }, (_, k) => s * 13 + start + k));
      }
    }
  }
  return melds;
}

function suitMask(cards, s) {
  let mask = 0;
  for (const c of cards) if (suit(c) === s) mask |= 1 << rank(c);
  return mask;
}

// The disjoint groups covering the most points. Ties go to leaving the
// earliest card uncovered, then to the earliest group: the bot's choices depend
// on this order, so changing it would change games (test/golden would fail).
function bestCover(cards, groups) {
  const pos = new Map(cards.map((c, i) => [c, i]));
  const masks = groups.map(g => g.reduce((acc, c) => acc | (1 << pos.get(c)), 0));
  const gains = groups.map(sumValues);
  let best = -1, chosen = [];
  const picked = [];
  (function search(open, gain) { // `open`: undecided cards that belong to some group
    if (!open) {
      if (gain > best) { best = gain; chosen = picked.slice(); }
      return;
    }
    const bit = open & -open;
    search(open & ~bit, gain);
    for (let k = 0; k < groups.length; k++) {
      if ((masks[k] & bit) && (masks[k] & open) === masks[k]) {
        picked.push(k);
        search(open & ~masks[k], gain + gains[k]);
        picked.pop();
      }
    }
  })(masks.reduce((a, m) => a | m, 0), 0);
  const covered = chosen.reduce((a, k) => a | masks[k], 0);
  return { deadwood: sumValues(cards) - best, chosen, deadwoodCards: cards.filter((_, i) => !(covered >> i & 1)) };
}

// Best arrangement: the melds that leave the least deadwood.
export function analyze(cards) {
  const melds = candidateMelds(cards);
  if (!melds.length) return { deadwood: sumValues(cards), melds: [], deadwoodCards: cards.slice() };
  const { deadwood, chosen, deadwoodCards } = bestCover(cards, melds);
  return { deadwood, melds: chosen.map(k => melds[k]), deadwoodCards };
}

// Every group of `cards` that can be laid off together on one end of a meld.
// Groups for the same end share the card next to the meld, so they can never
// both be chosen.
function layOffGroups(cards, meld) {
  const have = new Set(cards);
  if (rank(meld[0]) === rank(meld[1])) {
    return [0, 1, 2, 3].map(s => s * 13 + rank(meld[0])).filter(c => have.has(c)).map(c => [c]);
  }
  const groups = [];
  const extend = (from, step) => {
    const group = [];
    for (let c = from; have.has(c) && suit(c) === suit(meld[0]); c += step) {
      group.push(c);
      groups.push(group.slice());
    }
  };
  extend(Math.min(...meld) - 1, -1);
  extend(Math.max(...meld) + 1, 1);
  return groups;
}

// The defender's best result after laying off onto the knocker's melds.
export function bestDefense(cards, knockerMelds) {
  const own = candidateMelds(cards);
  const groups = [...own, ...knockerMelds.flatMap(m => layOffGroups(cards, m))];
  const { deadwood, chosen, deadwoodCards } = bestCover(cards, groups);
  return {
    deadwood,
    melds: chosen.filter(k => k < own.length).map(k => groups[k]),
    laid: chosen.filter(k => k >= own.length).flatMap(k => groups[k]),
    deadwoodCards,
  };
}

// ---------- fast deadwood ----------
// Same number as analyze(cards).deadwood, without working out the melds.

// RUN_POINTS[mask]: most points runs can cover among one suit's cards.
const RUN_POINTS = new Uint8Array(1 << 13);
for (let mask = 1; mask < RUN_POINTS.length; mask++) {
  const low = 31 - Math.clz32(mask & -mask);
  let best = RUN_POINTS[mask & (mask - 1)];
  let rest = mask, points = 0;
  for (let r = low; mask >> r & 1; r++) {
    points += value(r);
    rest &= ~(1 << r);
    if (r - low >= 2) best = Math.max(best, points + RUN_POINTS[rest]);
  }
  RUN_POINTS[mask] = best;
}

const suits = new Int32Array(4); // scratch: one 13-bit rank mask per suit

function mostCovered(setRanks) {
  if (!setRanks) {
    return RUN_POINTS[suits[0]] + RUN_POINTS[suits[1]] + RUN_POINTS[suits[2]] + RUN_POINTS[suits[3]];
  }
  const bit = setRanks & -setRanks, rest = setRanks & ~bit;
  const holders = [0, 1, 2, 3].filter(s => suits[s] & bit);
  const points = value(31 - Math.clz32(bit));
  let best = mostCovered(rest); // no set of this rank
  const trySet = leaveOut => {
    for (const s of holders) if (s !== leaveOut) suits[s] &= ~bit;
    best = Math.max(best, points * (leaveOut === -1 ? holders.length : 3) + mostCovered(rest));
    for (const s of holders) suits[s] |= bit;
  };
  trySet(-1);
  if (holders.length === 4) holders.forEach(trySet);
  return best;
}

export function deadwoodOf(cards) {
  suits.fill(0);
  let total = 0;
  for (const c of cards) {
    suits[suit(c)] |= 1 << rank(c);
    total += value(c);
  }
  const [a, b, c, d] = suits;
  return total - mostCovered((a & b & (c | d)) | (c & d & (a | b)));
}
