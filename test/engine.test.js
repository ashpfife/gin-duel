import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Hand, Match, replay, restoreMatch, RULES, LATEST_RULES, LEVELS } from '../js/engine.js';
import { analyze, bestDefense, deadwoodOf } from '../js/melds.js';
import { greedyDefense } from '../js/legacy.js';
import { rngFromSeed, shuffle } from '../js/rng.js';
import { newDeck, rank, sumValues, value } from '../js/cards.js';
import { encodeChallenge, decodeChallenge, mergePlayers, verifyPlayers, NewerLinkError } from '../js/share.js';
import { solveHand } from '../js/solver.js';
import { reviewHand, firstSplit, describe } from '../js/review.js';
import { matchLuck } from '../js/luck.js';
import { dailySeed, dailyDay, dailyRules } from '../js/daily.js';
import { greedy, playAs, playMatch, steady } from '../tools/players.js';
import { slowAnalyze, slowDefense } from './reference.js';

// Card helper: c('7h') -> int
const S = { s: 0, h: 1, d: 2, c: 3 };
const R = { A: 0, J: 10, Q: 11, K: 12 };
const c = str => {
  const r = str.slice(0, -1), s = str.slice(-1);
  return S[s] * 13 + (R[r] ?? Number(r) - 1);
};
const cs = s => s.split(' ').map(c);

test('same seed deals the same cards; different seeds differ', () => {
  const a = new Hand('abc', 0), b = new Hand('abc', 0), d = new Hand('xyz', 0);
  assert.deepEqual(a.hands, b.hands);
  assert.deepEqual(a.stock, b.stock);
  assert.notDeepEqual(a.hands.player, d.hands.player);
  assert.equal(a.hands.player.length, 10);
  assert.equal(a.stock.length, 31);
});

test('analyze finds optimal melds', () => {
  // 4-5-6-7♥ run, three 7s using 7♥ would conflict: best uses run + set of 8s
  const hand = cs('4h 5h 6h 7h 8s 8d 8c Kc Qs 2d');
  const a = analyze(hand);
  assert.equal(a.deadwood, 10 + 10 + 2);
  const gin = cs('Ah 2h 3h 4s 4d 4c 9c 10c Jc Qc');
  assert.equal(analyze(gin).deadwood, 0);
  // overlapping: 7s 7d 7h + 5h 6h  vs 5h 6h 7h run
  const ov = cs('7s 7d 7h 5h 6h Kd Kc Ks 2c 3c');
  // 777 + KKK leaves 5+6+2+3 = 16; run 5-6-7♥ + KKK would leave 19
  assert.equal(analyze(ov).deadwood, 16);
});

test('lay-offs extend the knocker’s runs and sets', () => {
  const knockerMelds = [cs('4h 5h 6h'), cs('9s 9d 9c')];
  const def = bestDefense(cs('3h 7h 8h 9h Kc Ks 2d'), knockerMelds);
  assert.ok(def.laid.includes(c('3h')));
  // 7-8-9♥ all lay off onto 4-5-6♥ (or meld themselves); deadwood = K + K + 2
  assert.equal(def.deadwood, 22);
});

test('replay reproduces live games exactly (random player, many seeds)', () => {
  for (let g = 0; g < 40; g++) {
    const seed = 'seed' + g;
    const rng = rngFromSeed('player' + g);
    const m = new Match(seed, 3);
    while (!m.over) {
      const h = m.hand;
      while (h.phase !== 'over') {
        if (h.turn === 'bot') { h.botTurn(); continue; }
        h.draw(rng() < 0.3 ? 'discard' : 'stock');
        const options = h.hands.player.filter(x => h.canDiscard(x));
        // Mostly sensible: discard the card that minimises deadwood
        options.sort((a, b) => h.deadwoodAfterDiscard(a) - h.deadwoodAfterDiscard(b));
        const card = rng() < 0.7 ? options[0] : options[Math.floor(rng() * options.length)];
        h.discard(card, h.canKnockWith(card) && rng() < 0.8);
      }
      m.recordHand();
    }
    // Resuming from any prefix of the log reproduces the same state
    const log = m.moveLog;
    for (const cut of [1, 5, Math.floor(log.length / 2), log.length - 1]) {
      let prefix = log.slice(0, cut);
      if (prefix.endsWith('!')) continue;
      const restored = restoreMatch(seed, 3, prefix);
      assert.equal(restored.liveLog, prefix);
    }
    const r = replay(seed, 3, m.moveLog);
    assert.equal(r.total, m.total);
    assert.deepEqual(r.results.map(x => x.playerScore), m.results.map(x => x.playerScore));
  }
});

test('scoring sanity across many bot-vs-bot style games', () => {
  const types = {};
  for (let g = 0; g < 200; g++) {
    const h = new Hand('s' + g, g % 2);
    while (h.phase !== 'over') {
      if (h.turn === 'bot') { h.botTurn(); continue; }
      h.draw('stock');
      const opts = h.hands.player.filter(x => h.canDiscard(x))
        .sort((a, b) => h.deadwoodAfterDiscard(a) - h.deadwoodAfterDiscard(b));
      h.discard(opts[0], h.canKnockWith(opts[0]));
    }
    const r = h.result;
    types[r.type] = (types[r.type] || 0) + 1;
    assert.ok(r.points >= 0);
    if (r.type === 'gin') assert.ok(r.points >= 25);
    if (r.type === 'undercut') assert.ok(r.points >= 25);
    // card conservation
    const all = [...h.hands.player, ...h.hands.bot, ...h.stock, ...h.discardPile];
    assert.equal(new Set(all).size, 52);
  }
  assert.ok(types.knock > 0, JSON.stringify(types));
});

test('tampered move logs are rejected', () => {
  assert.throws(() => replay('abc', 1, '0Z9!'));
  assert.throws(() => replay('abc', 2, ''));
});

test('challenge codes round-trip', () => {
  const data = { seed: 'k3j', numHands: 3, rules: 2, players: [{ name: 'Ash ♥', moves: '0A_1B!_0C' }] };
  assert.deepEqual(decodeChallenge(encodeChallenge(data)), data);
});

// ---------- rules never change ----------

for (const rules of Object.keys(RULES).map(Number)) {
  test(`rules ${rules}: recorded games still replay to the same scores`, () => {
    const games = JSON.parse(readFileSync(new URL(`./golden/rules-${rules}.json`, import.meta.url)));
    assert.ok(games.length >= 160);
    let bigGins = 0;
    for (const [seed, log, scores] of games) {
      const { results } = replay(seed, scores.length, log, rules);
      assert.deepEqual(results.map(r => r.playerScore), scores, seed);
      bigGins += results.filter(r => r.type === 'bigGin').length;
    }
    assert.equal(bigGins >= 6, !!RULES[rules].bigGin);
  });
}

test('links keep the rules they were made with', () => {
  const old = Buffer.from(JSON.stringify({ v: 1, s: 'abc', n: 1, p: [] })).toString('base64url');
  assert.equal(decodeChallenge(old).rules, 1);
  const code = v => Buffer.from(JSON.stringify({ v, s: 'abc', n: 1, p: [] })).toString('base64url');
  assert.throws(() => decodeChallenge(code(LATEST_RULES + 1)), NewerLinkError);
  for (const bad of [0, '1', null, 'constructor']) assert.throws(() => decodeChallenge(code(bad)), /Unrecognised/);
});

// ---------- big gin ----------

// A hand one draw from big gin: 10 cards held, `next` on top of the stock.
function nearBigGin(who, rules, next = '9s') {
  const h = new Hand('big', who === 'player' ? 0 : 1, rules);
  h.hands[who] = cs('As 2s 3s 4s 7d 8d 9d 10d 9h 9c');
  h.hands[who === 'player' ? 'bot' : 'player'] = cs('Kh Qh 2c 4c 6c 8c 10c Qc 3h 5h');
  h.piles = { player: [c('Jh'), c(next)], bot: [c('Js'), c(next)] };
  h.discardPile = [c('Kc')];
  return h;
}
const BIG_GIN_RULES = Object.values(LEVELS);

test('big gin: all 11 cards melded ends the hand for 31 plus their deadwood', () => {
  for (const rules of BIG_GIN_RULES) {
    const h = nearBigGin('player', rules);
    h.draw('stock');
    assert.equal(h.canBigGin(), true);
    h.bigGin();
    const loose = deadwoodOf(h.hands.bot);
    assert.equal(h.phase, 'over');
    assert.deepEqual([h.result.type, h.result.winner, h.result.points], ['bigGin', 'player', 31 + loose]);
    assert.equal(h.result.player.melds.flat().length, 11);
    assert.deepEqual(h.result.bot.laid, []);
    assert.equal(h.moves, '0*');
  }
});

test('big gin: works with a card taken from the discard pile, and is optional', () => {
  const h = nearBigGin('player', LEVELS.regular);
  h.discardPile = [c('9s')];
  h.draw('discard');
  assert.equal(h.canBigGin(), true);
  h.discard(c('4s'), true); // ordinary gin instead
  assert.deepEqual([h.result.type, h.result.points], ['gin', 25 + deadwoodOf(h.hands.bot)]);
});

test('big gin: every level of bot calls it', () => {
  for (const rules of BIG_GIN_RULES) {
    const h = nearBigGin('bot', rules);
    h.botTurn();
    assert.deepEqual([h.result.type, h.result.winner], ['bigGin', 'bot']);
    assert.equal(h.result.playerScore, -31 - deadwoodOf(h.hands.player));
  }
});

test('big gin: refused with a loose card, before drawing, or under older rules', () => {
  const loose = nearBigGin('player', LEVELS.regular, 'Qs');
  assert.throws(() => loose.bigGin(), /Not a big gin/);
  loose.draw('stock');
  assert.throws(() => loose.bigGin(), /Not a big gin/);
  for (const rules of [1, 2, 3, 4, 5]) {
    const h = nearBigGin('player', rules);
    h.draw('stock');
    assert.throws(() => h.bigGin(), /Not a big gin/);
  }
  assert.throws(() => replay('abc', 1, '0*'), /Not a big gin/);
});

// ---------- skill levels ----------

for (const [level, rules] of Object.entries(LEVELS)) {
  test(`${level} bot: throws its highest loose card, or knocks, when it has no draws left`, () => {
    const { bot } = RULES[rules];
    let turns = 0, knocks = 0;
    for (const cards of randomHands(3000, 25, `late${level}`)) {
      const hand = cards.slice(0, 11), stockLeft = 2 + turns % 2;
      const seen = { discardPile: cards.slice(11, 23), playerPicked: cards.slice(23), playerDiscarded: [], stockLeft };
      const { card, knock } = bot.chooseDiscard(hand, hand[10], seen);
      const after = c => deadwoodOf(hand.filter(x => x !== c));
      const options = hand.slice(0, 10);
      const least = Math.min(...options.map(after));
      assert.equal(after(card), least);
      assert.equal(value(card), Math.max(...options.filter(c => after(c) === least).map(value)));
      if (stockLeft === 2) assert.equal(knock, least <= 10); // its last chance to score
      turns++;
      knocks += knock;
    }
    assert.ok(knocks > 100 && knocks < turns);
  });

  test(`${level} bot: always makes the same choice in the same position`, () => {
    const { bot } = RULES[rules];
    for (const cards of randomHands(500, 25, `same${level}`)) {
      const seen = { discardPile: cards.slice(11, 20), playerPicked: cards.slice(20, 22), playerDiscarded: [], stockLeft: 16 };
      const hand = cards.slice(0, 11);
      const choice = bot.chooseDiscard(hand, null, seen);
      assert.deepEqual(bot.chooseDiscard(hand.slice(), null, seen), choice);
      assert.ok(hand.includes(choice.card));
    }
  });
}

test('stronger levels win more points', () => {
  const wins = rules => {
    let points = 0;
    for (let g = 0; g < 300; g++) points -= playMatch(`level${g}`, 2, playAs(RULES[LEVELS.regular].bot), '', rules).total;
    return points / 600;
  };
  const [beginner, regular, expert] = Object.values(LEVELS).map(wins);
  assert.ok(beginner < regular - 3 && regular < expert - 1, `${beginner} ${regular} ${expert}`);
});

test('bots avoid maths that differs between browsers', () => {
  const source = readFileSync(new URL('../js/bots.js', import.meta.url), 'utf8').replace(/\/\/.*/g, '');
  const used = new Set(source.match(/Math\.\w+|\*\*/g));
  for (const f of used) assert.ok(['Math.max', 'Math.min', 'Math.floor', 'Math.abs', 'Math.imul'].includes(f), f);
});

// ---------- meld maths ----------

// Random hands, mostly drawn from few ranks and suits so melds overlap.
function* randomHands(count, size, seed) {
  const rng = rngFromSeed(seed);
  for (let i = 0; i < count; i++) {
    const ranks = [13, 9, 6][i % 3], cards = i % 2 ? 52 : 39;
    yield shuffle(newDeck().filter(x => rank(x) < ranks && x < cards), rng).slice(0, size);
  }
}

test('fast meld search matches the original, tie-breaks included', () => {
  for (const size of [10, 11]) {
    for (const hand of randomHands(3000, size, `melds${size}`)) {
      const slow = slowAnalyze(hand);
      assert.deepEqual(analyze(hand), slow);
      assert.equal(deadwoodOf(hand), slow.deadwood);
    }
  }
});

test('lay-offs match a brute-force search', () => {
  let laidOff = 0;
  for (const cards of randomHands(4000, 17, 'defense')) {
    const { melds } = analyze(cards.slice(0, 10));
    const defender = cards.slice(10);
    const d = bestDefense(defender, melds);
    assert.equal(d.deadwood, slowDefense(defender, melds));
    assert.equal(d.deadwood, sumValues(d.deadwoodCards));
    assert.deepEqual([...d.melds.flat(), ...d.laid, ...d.deadwoodCards].sort(), defender.slice().sort());
    if (d.laid.length) laidOff++;
  }
  assert.ok(laidOff > 200, `only ${laidOff} hands had lay-offs`);
});

test('a card that fits two melds is laid off where it helps most', () => {
  const defender = cs('7h 8h Ks Qd 2c');
  const melds = [cs('7s 7d 7c'), cs('4h 5h 6h')];
  assert.equal(bestDefense(defender, melds).deadwood, 22);
  assert.equal(bestDefense(defender, melds.toReversed()).deadwood, 22);
  assert.equal(greedyDefense(defender, melds).deadwood, 30); // rules 1 keeps its mistake
});

// ---------- the deal ----------

test('rules 2: your stock cards don’t depend on what anyone did before', () => {
  for (let g = 0; g < 30; g++) {
    const draws = [steady(), greedy, steady(0.8)].map((player, i) => {
      const h = playMatch(`lanes${g}`, 1, player, `p${i}`).hand;
      return who => h.events.filter(e => e.who === who && e.source === 'stock').map(e => e.card);
    });
    for (const who of ['player', 'bot']) {
      const lists = draws.map(d => d(who)).sort((a, b) => b.length - a.length);
      for (const l of lists) assert.deepEqual(l, lists[0].slice(0, l.length));
    }
  }
});

test('a side whose pile runs out draws from the other', () => {
  const h = new Hand('empty', 0);
  h.piles.player.length = 0;
  const expected = h.piles.bot.at(-1);
  assert.equal(h.draw('stock'), expected);
});

// ---------- standings ----------

test('players sharing a name, or a line of play, all stay in the standings', () => {
  const list = [{ name: 'Ash', moves: 'x' }];
  assert.equal(mergePlayers(list, { name: 'Ash', moves: 'y' }).length, 2);
  assert.equal(mergePlayers(list, { name: 'Sam', moves: 'x' }).length, 2);
  assert.equal(mergePlayers(list, { name: 'Ash', moves: 'x' }).length, 1);
  assert.equal(verifyPlayers('abc', 1, 2, [{ name: 'Ash', moves: '0Z9!' }])[0].valid, false);
});

// ---------- solver, luck, review, daily ----------

test('the solver’s lines are real games and beat ordinary play', () => {
  for (const rules of [1, 2]) {
    for (const seed of ['k3', 'solve1']) {
      const hands = [0, 1, 2].map(i => solveHand(seed, i, rules, 8));
      const { results } = replay(seed, 3, hands.map(x => x.moves).join('_'), rules);
      assert.deepEqual(results.map(r => r.playerScore), hands.map(x => x.score));
      const ordinary = playMatch(seed, 3, steady(), seed, rules);
      results.forEach((r, i) => assert.ok(r.playerScore >= ordinary.results[i].playerScore, `${seed} hand ${i}`));
    }
  }
});

test('the solver stops on a deck where both sides can swap discards forever', () => {
  assert.ok(solveHand('k3', 1, 2, 30).score > 0);
});

test('big gins in real games replay, resume, review and link correctly', () => {
  const found = { player: 0, bot: 0 };
  for (let g = 0; g < 4000 && !(found.player && found.bot); g++) {
    const m = playMatch(`biggin${g}`, 1, playAs(RULES[LEVELS.expert].bot), '', LEVELS.beginner);
    if (m.results[0].type !== 'bigGin') continue;
    found[m.results[0].winner]++;
    const [p] = verifyPlayers(m.seed, 1, m.rules, decodeChallenge(encodeChallenge(
      { seed: m.seed, numHands: 1, rules: m.rules, players: [{ name: 'Ash', moves: m.moveLog }] })).players);
    assert.deepEqual([p.valid, p.total], [true, m.total]);
    assert.equal(restoreMatch(m.seed, 1, m.moveLog, m.rules).hand.result.type, 'bigGin');
    const { events, frames } = reviewHand(m.seed, 0, m.moveLog, m.rules);
    assert.equal(describe(events.at(-1)), 'went big gin');
    assert.equal(frames.length, events.length + 1);
    assert.ok(Number.isFinite(matchLuck(m.seed, m.moveLog, m.rules)));
    assert.ok(solveHand(m.seed, 0, m.rules, 8).score >= m.total);
  }
  assert.ok(found.player && found.bot, JSON.stringify(found));
});

test('luck averages out to about zero, and removing it narrows the spread', () => {
  const raw = [], adjusted = [];
  for (let g = 0; g < 500; g++) {
    const m = playMatch(`luck${g}`, 2, steady(0.2), `l${g}`);
    raw.push(m.total);
    adjusted.push(m.total - matchLuck(m.seed, m.moveLog, m.rules));
  }
  const mean = xs => xs.reduce((a, x) => a + x, 0) / xs.length;
  const sd = xs => Math.sqrt(mean(xs.map(x => (x - mean(xs)) ** 2)));
  assert.ok(Math.abs(mean(raw) - mean(adjusted)) < 3, `mean luck ${mean(raw) - mean(adjusted)}`);
  assert.ok(sd(adjusted) < 0.95 * sd(raw), `${sd(adjusted)} vs ${sd(raw)}`);
});

test('firstSplit finds the first choice two players made differently', () => {
  let splits = 0;
  for (let g = 0; g < 40; g++) {
    const [a, b] = [steady(), steady(0.35)].map((p, i) => playMatch(`split${g}`, 1, p, `s${i}${g}`));
    const [ra, rb] = [a, b].map(m => reviewHand(m.seed, 0, m.moveLog, m.rules));
    assert.equal(ra.frames.length, ra.events.length + 1);
    assert.equal(firstSplit(ra, ra), null);
    const split = firstSplit(ra, rb);
    assert.equal(split === null, a.moveLog === b.moveLog);
    if (!split) continue;
    splits++;
    assert.equal(split.a.who, 'player');
    assert.equal(split.b.who, 'player');
    assert.deepEqual(ra.frames[split.step], rb.frames[split.step]); // same table, different choice
  }
  assert.ok(splits > 10);
});

test('daily decks: one per day, and the day can be read back', () => {
  assert.equal(dailySeed('2026-12-24'), 'daily-2026-12-24-c'); // published days never change
  for (const day of ['2020-01-01', '2026-12-24', '2027-03-28', '2099-12-31']) {
    assert.equal(dailySeed(day), dailySeed(day));
    assert.equal(dailyDay(dailySeed(day)), day);
  }
  assert.equal(dailyRules('2026-12-25'), 2); // links to published days keep their bot
  assert.equal(dailyRules('2026-12-26'), 4);
  assert.equal(dailyRules('2026-12-27'), 7);
  assert.equal(dailyDay('daily-2026-12-20'), '2026-12-20'); // links from before decks were picked
  assert.equal(dailyDay('k3jx92ab'), null);
});
