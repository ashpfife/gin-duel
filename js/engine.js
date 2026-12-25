// Game engine: one hand of gin rummy between the player and the bot, plus a
// match of several hands. Everything is deterministic from (rules, seed, hand
// index, player moves), so any result can be re-played and verified from its move log.
import { rngFromSeed, shuffle } from './rng.js';
import { newDeck, cardToChar, charToCard, label } from './cards.js';
import { analyze, bestDefense, deadwoodOf } from './melds.js';
import { greedyDefense } from './legacy.js';
import * as bot from './bot.js';
import { makeBot, SKILLS } from './bots.js';

export const GIN_BONUS = 25;
export const BIG_GIN_BONUS = 31;
export const UNDERCUT_BONUS = 25;
export const KNOCK_LIMIT = 10;

// Every link says which rules it was played under. Published rules never change:
// to alter the bot, the deal or the scoring, add a new version here and record
// games for it in test/golden (see README).
//   sharedStock: both sides draw from one pile, so taking a discard shifts every
//   later stock card. Otherwise each side has its own pile, and your nth stock
//   card is the same whatever anyone did before it.
//   level: the bot's skill level, for versions that have one.
//   bigGin: melding all 11 cards ends the hand without a discard.
const skilled = (level, bigGin = false) =>
  ({ level, bot: makeBot(SKILLS[level]), defense: bestDefense, sharedStock: false, bigGin });
export const RULES = {
  1: { bot, defense: greedyDefense, sharedStock: true },
  2: { bot, defense: bestDefense, sharedStock: false },
  3: skilled('beginner'),
  4: skilled('regular'),
  5: skilled('expert'),
  6: skilled('beginner', true),
  7: skilled('regular', true),
  8: skilled('expert', true),
};
export const LATEST_RULES = 8;

// The rules for new games at each level.
export const LEVELS = { beginner: 6, regular: 7, expert: 8 };
export const DEFAULT_RULES = LEVELS.regular;

// Stands in for a discard in the move log.
const BIG_GIN_MOVE = '*';

const other = who => (who === 'player' ? 'bot' : 'player');

export class Hand {
  constructor(seed, index, rules = DEFAULT_RULES) {
    if (!Object.hasOwn(RULES, rules)) throw new Error(`Unknown rules ${rules}`);
    this.seed = seed;
    this.index = index;
    this.rules = rules;
    const deck = shuffle(newDeck(), rngFromSeed(`${seed}|hand${index}`));
    this.starter = index % 2 === 0 ? 'player' : 'bot';
    this.hands = { player: [], bot: [] };
    for (let i = 0; i < 10; i++) {
      this.hands[this.starter].push(deck.pop());
      this.hands[other(this.starter)].push(deck.pop());
    }
    this.discardPile = [deck.pop()];
    if (RULES[rules].sharedStock) {
      this.piles = { player: deck, bot: deck };
    } else {
      this.piles = { [this.starter]: [], [other(this.starter)]: [] };
      deck.reverse().forEach((c, i) => this.piles[i % 2 ? other(this.starter) : this.starter].unshift(c));
    }
    this.turn = this.starter;
    this.phase = 'draw'; // 'draw' | 'discard' | 'over'
    this.takenFromDiscard = null;
    this.lastDrawn = null;
    this.moves = '';
    this.events = [];
    this.result = null;
    this.playerPicked = [];
    this.playerDiscarded = [];
  }

  get discardTop() {
    return this.discardPile[this.discardPile.length - 1];
  }

  get stock() {
    const { player, bot: bots } = this.piles;
    return player === bots ? player : [...bots, ...player];
  }

  get stockLeft() {
    const { player, bot: bots } = this.piles;
    return player === bots ? player.length : player.length + bots.length;
  }

  // The pile `who` draws from next (the other side's if their own has run out).
  pileFor(who) {
    return this.piles[who].length ? this.piles[who] : this.piles[other(who)];
  }

  // A copy to explore moves on. It doesn't record events.
  clone() {
    const h = Object.create(Hand.prototype);
    Object.assign(h, this);
    h.hands = { player: this.hands.player.slice(), bot: this.hands.bot.slice() };
    const pile = this.piles.player.slice();
    h.piles = { player: pile, bot: this.piles.bot === this.piles.player ? pile : this.piles.bot.slice() };
    h.discardPile = this.discardPile.slice();
    h.playerPicked = this.playerPicked.slice();
    h.playerDiscarded = this.playerDiscarded.slice();
    h.events = null;
    return h;
  }

  botContext() {
    return {
      discardPile: this.discardPile.slice(),
      playerPicked: this.playerPicked.filter(c => this.hands.player.includes(c)),
      playerDiscarded: this.playerDiscarded.slice(),
      stockLeft: this.stockLeft,
    };
  }

  draw(source) {
    if (this.phase !== 'draw') throw new Error('Not time to draw');
    const who = this.turn;
    let card;
    if (source === 'discard') {
      if (!this.discardPile.length) throw new Error('Discard pile is empty');
      card = this.discardPile.pop();
      this.takenFromDiscard = card;
      if (who === 'player') this.playerPicked.push(card);
    } else if (source === 'stock') {
      card = this.pileFor(who).pop();
      this.takenFromDiscard = null;
    } else {
      throw new Error(`Bad draw source ${source}`);
    }
    this.hands[who].push(card);
    this.lastDrawn = card;
    this.phase = 'discard';
    if (who === 'player') this.moves += source === 'discard' ? '1' : '0';
    this.events?.push({ who, type: 'draw', source, card });
    return card;
  }

  // Deadwood the current player would have after discarding `card`.
  deadwoodAfterDiscard(card, who = this.turn) {
    return deadwoodOf(this.hands[who].filter(c => c !== card));
  }

  canDiscard(card, who = this.turn) {
    return this.phase === 'discard' && this.turn === who &&
      this.hands[who].includes(card) && card !== this.takenFromDiscard;
  }

  canKnockWith(card, who = this.turn) {
    return this.canDiscard(card, who) && this.deadwoodAfterDiscard(card, who) <= KNOCK_LIMIT;
  }

  discard(card, knock = false) {
    const who = this.turn;
    if (!this.canDiscard(card, who)) throw new Error(`Can't discard ${label(card)}`);
    if (knock && !this.canKnockWith(card, who)) throw new Error('Deadwood too high to knock');
    this.hands[who] = this.hands[who].filter(c => c !== card);
    this.discardPile.push(card);
    if (who === 'player') {
      this.moves += cardToChar(card) + (knock ? '!' : '');
      this.playerDiscarded.push(card);
    }
    this.events?.push({ who, type: 'discard', card, knock });
    this.takenFromDiscard = null;
    this.lastDrawn = null;

    if (knock) return this.finishKnock(who);
    if (this.stockLeft <= 2) return this.finishDead();
    this.turn = other(who);
    this.phase = 'draw';
  }

  // All 11 cards melded: the hand can end right away, with nothing discarded.
  canBigGin(who = this.turn) {
    return !!RULES[this.rules].bigGin && this.phase === 'discard' && this.turn === who &&
      deadwoodOf(this.hands[who]) === 0;
  }

  bigGin() {
    const who = this.turn;
    if (!this.canBigGin(who)) throw new Error('Not a big gin');
    if (who === 'player') this.moves += BIG_GIN_MOVE;
    this.events?.push({ who, type: 'bigGin' });
    this.takenFromDiscard = null;
    this.lastDrawn = null;
    return this.finishKnock(who);
  }

  botDraw() {
    if (this.turn !== 'bot' || this.phase !== 'draw') throw new Error('Not the bot’s draw');
    return this.draw(RULES[this.rules].bot.chooseDraw(this.hands.bot, this.botContext()));
  }

  // Returns { card, knock }, or { bigGin: true } if the bot didn't discard.
  botDiscard() {
    if (this.turn !== 'bot' || this.phase !== 'discard') throw new Error('Not the bot’s discard');
    if (this.canBigGin('bot')) {
      this.bigGin();
      return { bigGin: true };
    }
    const { card, knock } = RULES[this.rules].bot.chooseDiscard(this.hands.bot, this.takenFromDiscard, this.botContext());
    this.discard(card, knock);
    return { card, knock };
  }

  botTurn() {
    this.botDraw();
    this.botDiscard();
  }

  finishDead() {
    this.phase = 'over';
    this.result = {
      type: 'dead', winner: null, points: 0, playerScore: 0,
      player: analyze(this.hands.player), bot: analyze(this.hands.bot),
    };
    return this.result;
  }

  finishKnock(knocker) {
    const defender = other(knocker);
    const k = analyze(this.hands[knocker]);
    let type, winner, points, defense;
    if (k.deadwood === 0) {
      defense = { ...analyze(this.hands[defender]), laid: [] };
      const big = this.hands[knocker].length === 11;
      type = big ? 'bigGin' : 'gin'; winner = knocker;
      points = (big ? BIG_GIN_BONUS : GIN_BONUS) + defense.deadwood;
    } else {
      defense = RULES[this.rules].defense(this.hands[defender], k.melds);
      if (defense.deadwood <= k.deadwood) {
        type = 'undercut'; winner = defender; points = UNDERCUT_BONUS + (k.deadwood - defense.deadwood);
      } else {
        type = 'knock'; winner = knocker; points = defense.deadwood - k.deadwood;
      }
    }
    this.phase = 'over';
    this.result = {
      type, knocker, winner, points,
      playerScore: winner === 'player' ? points : -points,
      [knocker]: { ...k, laid: [] },
      [defender]: defense,
    };
    return this.result;
  }
}

export class Match {
  constructor(seed, numHands, rules = DEFAULT_RULES) {
    this.seed = seed;
    this.numHands = numHands;
    this.rules = rules;
    this.results = [];
    this.handMoves = [];
    this.hand = new Hand(seed, 0, rules);
  }
  get handIndex() { return this.results.length; }
  get total() { return this.results.reduce((a, r) => a + r.playerScore, 0); }
  get over() { return this.results.length >= this.numHands; }

  // Call once the current hand's phase is 'over'.
  recordHand() {
    this.results.push(this.hand.result);
    this.handMoves.push(this.hand.moves);
    if (!this.over) this.hand = new Hand(this.seed, this.results.length, this.rules);
  }
  get moveLog() { return this.handMoves.join('_'); }
  // Includes the hand in progress (or finished but not yet recorded).
  get liveLog() {
    return this.over ? this.moveLog : [...this.handMoves, this.hand.moves].join('_');
  }
}

// Apply one hand's worth of player moves (bot turns are played automatically).
// With partial=true the moves may stop mid-hand (used to resume a saved game).
// onStep(hand) is called at the start and after every draw and discard.
function applyHandMoves(h, m, partial, onStep = () => {}) {
  let p = 0;
  onStep(h);
  while (h.phase !== 'over') {
    if (h.turn === 'bot') {
      if (h.phase === 'draw') h.botDraw(); else h.botDiscard();
      onStep(h);
      continue;
    }
    if (h.phase === 'draw') {
      if (partial && p >= m.length) return;
      const d = m[p++];
      if (d !== '0' && d !== '1') throw new Error('Bad draw code');
      h.draw(d === '1' ? 'discard' : 'stock');
      onStep(h);
    }
    if (partial && p >= m.length) return;
    if (m[p] === BIG_GIN_MOVE) {
      p++;
      h.bigGin();
      onStep(h);
      continue;
    }
    const card = charToCard(m[p++] ?? '');
    const knock = m[p] === '!';
    if (knock) p++;
    h.discard(card, knock);
    onStep(h);
  }
  if (p !== m.length) throw new Error('Move log continues after the hand ended');
}

// Re-play one finished hand, watching each step.
export function replayHand(seed, index, moves, rules, onStep) {
  const h = new Hand(seed, index, rules);
  applyHandMoves(h, moves, false, onStep);
  return h;
}

// Re-play a full match from its move log. Throws if the log is invalid.
export function replay(seed, numHands, moveLog, rules = DEFAULT_RULES) {
  const parts = moveLog.split('_');
  if (parts.length !== numHands) throw new Error('Move log has the wrong number of hands');
  const results = [];
  for (let i = 0; i < numHands; i++) {
    results.push(replayHand(seed, i, parts[i], rules).result);
  }
  return { results, total: results.reduce((a, r) => a + r.playerScore, 0) };
}

// Rebuild an in-progress match from a (possibly partial) move log.
export function restoreMatch(seed, numHands, moveLog, rules = DEFAULT_RULES) {
  const m = new Match(seed, numHands, rules);
  const parts = moveLog ? moveLog.split('_') : [''];
  parts.forEach((part, i) => {
    const last = i === parts.length - 1;
    applyHandMoves(m.hand, part, last);
    if (!last) {
      if (m.hand.phase !== 'over') throw new Error('Saved hand did not finish');
      m.recordHand();
    }
  });
  return m;
}
