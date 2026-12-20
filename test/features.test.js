import test from 'node:test';
import assert from 'node:assert/strict';
import { Hand, Match, replay, restoreMatch } from '../js/engine.js';
import { LEVELS, normalizeLevel } from '../js/bot.js';
import { encodeChallenge, decodeChallenge, verifyPlayers } from '../js/share.js';
import { isDay, dailyLevel, shiftDay, dayNumber } from '../js/daily.js';
import { computeStats, dailyStreak, bestStreak, achievements } from '../js/stats.js';

// Play a whole match with the player seat driven by a bot strategy.
function autoMatch(seed, hands, level, playerLevel = 'medium') {
  const m = new Match(seed, hands, level);
  while (!m.over) {
    const h = m.hand;
    while (h.phase !== 'over') {
      if (h.turn === 'bot') h.botTurn(); else h.autoTurn('player', playerLevel);
    }
    m.recordHand();
  }
  return m;
}

for (const level of LEVELS) {
  test(`${level} bot: replay reproduces live games, resume works mid-hand`, () => {
    for (let g = 0; g < 8; g++) {
      const m = autoMatch(`lv-${level}-${g}`, 2, level);
      const r = replay(m.seed, 2, m.moveLog, level);
      assert.equal(r.total, m.total);
      const half = m.moveLog.slice(0, Math.floor(m.moveLog.length / 2));
      const restored = restoreMatch(m.seed, 2, half, level);
      assert.equal(restored.liveLog, half);
    }
  });
}

test('medium clearly beats easy over many hands', () => {
  const net = (a, b, n) => {
    let t = 0;
    for (let g = 0; g < n; g++) {
      const h = new Hand('ladder' + g, g % 2, b);
      while (h.phase !== 'over') { if (h.turn === 'bot') h.botTurn(); else h.autoTurn('player', a); }
      t += h.result.playerScore;
    }
    return t / n;
  };
  assert.ok(net('medium', 'easy', 120) > 4, 'medium beats easy clearly');
});

test('coach hints never change the game', () => {
  const a = new Hand('hint-seed', 0, 'easy');
  const b = new Hand('hint-seed', 0, 'easy');
  while (a.phase !== 'over') {
    if (a.turn === 'bot') { a.botTurn(); b.botTurn(); continue; }
    const tip = a.hint();
    assert.ok(tip);
    a.autoTurn('player', 'medium');
    b.autoTurn('player', 'medium');
  }
  assert.deepEqual(a.result.playerScore, b.result.playerScore);
  assert.equal(a.moves, b.moves);
});

test('challenge links: v2 keeps the level, v1 links use the classic bot', () => {
  const v2 = decodeChallenge(encodeChallenge({ seed: 's', numHands: 1, level: 'easy', players: [] }));
  assert.equal(v2.level, 'easy');
  const v1code = Buffer.from(JSON.stringify({ v: 1, s: 'old', n: 1, p: [] })).toString('base64url');
  assert.equal(decodeChallenge(v1code).level, 'classic');
  assert.equal(normalizeLevel('nonsense'), 'medium');
  const m = autoMatch('v1deck', 1, 'classic');
  const [p] = verifyPlayers('v1deck', 1, [{ name: 'A', moves: m.moveLog }], 'classic');
  assert.ok(p.valid);
  assert.equal(p.total, m.total);
});

test('daily helpers', () => {
  assert.ok(isDay('2026-12-20'));
  assert.ok(!isDay('2026-02-30'));
  assert.ok(!isDay('20261220'));
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(dayNumber(shiftDay('2026-03-01', -1)), dayNumber('2026-03-01') - 1);
  const levels = new Set(Array.from({ length: 7 }, (_, i) => dailyLevel(shiftDay('2026-12-20', i))));
  assert.deepEqual([...levels].sort(), ['easy', 'hard', 'medium']);
});

test('stats, streaks and achievements', () => {
  const games = [
    { mode: 'daily', day: '2026-12-18', level: 'hard', total: 30, hints: 0, summary: [{ t: 'gin', w: 'p', s: 30 }] },
    { mode: 'daily', day: '2026-12-19', level: 'easy', total: -5, hints: 0, summary: [{ t: 'knock', w: 'b', s: -5 }] },
    { mode: 'daily', day: '2026-12-20', level: 'medium', total: 55, hints: 0, summary: [{ t: 'undercut', w: 'p', s: 55 }] },
    { mode: 'custom', level: 'hard', total: 12, hints: 3, summary: [{ t: 'knock', w: 'p', s: 12 }] },
  ];
  const s = computeStats(games);
  assert.equal(s.games, 4);
  assert.equal(s.wins, 3);
  assert.equal(s.gins, 1);
  assert.equal(s.undercuts, 1);
  assert.equal(s.byLevel.hard.wins, 2);
  assert.equal(s.noHintHardWins, 1);
  assert.equal(dailyStreak(s.dailyDays, '2026-12-20'), 3);
  assert.equal(dailyStreak(s.dailyDays, '2026-12-21'), 3);
  assert.equal(dailyStreak(s.dailyDays, '2026-12-22'), 0);
  assert.equal(bestStreak(['2026-01-01', '2026-01-02', '2026-01-05']), 2);
  const earned = achievements(s).filter(a => a.earned).map(a => a.id);
  for (const id of ['first', 'gin', 'undercut', 'hard', 'nohint', 'big', 'streak3']) assert.ok(earned.includes(id), id);
  assert.ok(!earned.includes('streak7'));
});
