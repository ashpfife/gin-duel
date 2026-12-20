// Daily deal rules shared by the page and the server.

export const DAILY_HANDS = 3;

// The daily opponent rotates through the week so the leaderboard sees every bot.
const ROTATION = ['medium', 'hard', 'easy', 'medium', 'hard', 'medium', 'hard'];

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDay(s) {
  const m = DAY_RE.exec(s || '');
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.toISOString().slice(0, 10) === s;
}

export const dayNumber = day => Math.floor(Date.parse(day + 'T00:00:00Z') / 86400000);

export function dailyLevel(day) {
  return ROTATION[((dayNumber(day) % 7) + 7) % 7];
}

// The player's local calendar day: everyone plays "today" on their own clock.
export function localDay(date = new Date()) {
  const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function shiftDay(day, delta) {
  return new Date((dayNumber(day) + delta) * 86400000).toISOString().slice(0, 10);
}

// The public seed used for the daily when playing without an account. Ranked
// dailies use a secret seed from the server, so the ranked deck can't be
// previewed by playing this one.
export const guestDailySeed = day => `daily-${day}`;
