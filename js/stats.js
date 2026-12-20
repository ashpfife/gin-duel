// Lifetime stats and achievements, computed from finished games. Shared by
// the page (guest games kept in the browser) and the server (account games).
// Each game needs: { mode, level, day, total, hints, summary: [{t, w, p, s}] }.
import { LEVELS } from './bot.js';
import { shiftDay } from './daily.js';

export function computeStats(games) {
  const s = {
    games: 0, wins: 0, losses: 0, ties: 0, points: 0, best: null,
    hands: 0, handsWon: 0, gins: 0, undercuts: 0, knocks: 0, undercutBy: 0, ginsAgainst: 0,
    byLevel: Object.fromEntries(LEVELS.map(l => [l, { games: 0, wins: 0 }])),
    dailies: 0, dailyDays: [], noHintHardWins: 0, bigWin: null,
  };
  for (const g of games) {
    if (g.total == null) continue;
    s.games++;
    s.points += g.total;
    if (g.total > 0) s.wins++; else if (g.total < 0) s.losses++; else s.ties++;
    if (s.best === null || g.total > s.best) s.best = g.total;
    if (s.byLevel[g.level]) {
      s.byLevel[g.level].games++;
      if (g.total > 0) s.byLevel[g.level].wins++;
    }
    if (g.level === 'hard' && g.total > 0 && !g.hints) s.noHintHardWins++;
    if (g.mode === 'daily' && g.day) { s.dailies++; s.dailyDays.push(g.day); }
    for (const h of g.summary || []) {
      s.hands++;
      if (h.w === 'p') s.handsWon++;
      if (h.t === 'gin') h.w === 'p' ? s.gins++ : s.ginsAgainst++;
      if (h.t === 'undercut') h.w === 'p' ? s.undercuts++ : s.undercutBy++;
      if (h.t === 'knock' && h.w === 'p') s.knocks++;
    }
  }
  s.dailyDays = [...new Set(s.dailyDays)].sort();
  return s;
}

// Consecutive days of dailies ending today (or yesterday, if today's isn't done yet).
export function dailyStreak(days, today) {
  const set = new Set(days);
  let d = set.has(today) ? today : shiftDay(today, -1);
  let n = 0;
  while (set.has(d)) { n++; d = shiftDay(d, -1); }
  return n;
}

export function bestStreak(days) {
  let best = 0, run = 0, prev = null;
  for (const d of [...days].sort()) {
    run = prev && shiftDay(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return best;
}

export const ACHIEVEMENTS = [
  { id: 'first', icon: '♠', name: 'First Deal', desc: 'Finish a game.', test: s => s.games >= 1 },
  { id: 'gin', icon: '★', name: 'Gin!', desc: 'Go gin in any hand.', test: s => s.gins >= 1 },
  { id: 'undercut', icon: '↯', name: 'The Undercut', desc: 'Undercut a bot’s knock.', test: s => s.undercuts >= 1 },
  { id: 'easy', icon: 'L', name: 'Lulu, Bested', desc: 'Win a game against Lulu (easy).', test: s => s.byLevel.easy.wins >= 1 },
  { id: 'medium', icon: 'F', name: 'Fitz, Folded', desc: 'Win a game against Fitz (medium).', test: s => s.byLevel.medium.wins >= 1 },
  { id: 'hard', icon: 'B', name: 'The Baroness Falls', desc: 'Win a game against the Baroness (hard).', test: s => s.byLevel.hard.wins >= 1 },
  { id: 'nohint', icon: '◆', name: 'Unassisted', desc: 'Beat the Baroness without using the coach.', test: s => s.noHintHardWins >= 1 },
  { id: 'big', icon: '♛', name: 'High Roller', desc: 'Finish a game at +50 or better.', test: s => (s.best ?? -1) >= 50 },
  { id: 'streak3', icon: '3', name: 'Daily Habit', desc: 'Play the daily deal 3 days running.', test: (s, x) => x.bestStreak >= 3 },
  { id: 'streak7', icon: '7', name: 'Devotee', desc: 'Play the daily deal 7 days running.', test: (s, x) => x.bestStreak >= 7 },
  { id: 'gin10', icon: '✦', name: 'Gin Machine', desc: 'Go gin 10 times.', test: s => s.gins >= 10 },
  { id: 'games25', icon: '♣', name: 'Regular at the Table', desc: 'Finish 25 games.', test: s => s.games >= 25 },
];

export function achievements(stats) {
  const extra = { bestStreak: bestStreak(stats.dailyDays) };
  return ACHIEVEMENTS.map(a => ({ ...a, earned: !!a.test(stats, extra) }));
}
