// The daily deck. Each day has several candidate decks, and SALTS says which
// one to use, picked in advance by tools/curate-daily.js: every hand can be
// won, and careful play is rewarded. Days outside the table use deck "a".
const FIRST_DAY = '2026-12-24';
const SALTS = [ // 2026-12-24 to 2027-12-31
  'ciiledelfjjfcffdbklfjadiljaifiajfjhikgeddbddigijbehhaiglghhjjhdehjbhklblkkbjaddhhcgekgackedab',
  'hjechajldelcfdhhiiejbdfcfidjbkhajkefidhehhgaclifijjkgbhaickchijhfdjdjfkfddeaflbcdahldjjjbajji',
  'abdfkcahdglbkgebjlljikiekdcllijhhejiglighegckjedfajbdihlcdhabgkcckhbfgecgadebchgjbgaglahhfkfk',
  'gdfgdghjbkacbbdgbfkcdehjdilljabdcjebcgjdahaajllfcblckbafedhiejjabjcalkiilgbbbiaajcbahibgeakkk',
  'b',
].join('');

// Everyone plays the daily deck under the same rules. Each entry is the first
// day a rules version applies. Only add days that haven't started anywhere yet.
const DAILY_RULES = [
  ['2026-12-27', 7], // regular bot, big gin
  ['2026-12-26', 4], // regular bot
];
export const dailyRules = day => DAILY_RULES.find(([first]) => day >= first)?.[1] ?? 2;

const pad = n => String(n).padStart(2, '0');
export const dayName = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const dayNumber = day => Date.parse(`${day}T00:00:00Z`) / 86400000;

export const dailySeedWith = (day, salt) => `daily-${day}-${salt}`;
export const dailySeed = day => dailySeedWith(day, SALTS[dayNumber(day) - dayNumber(FIRST_DAY)] ?? 'a');

// "2026-12-24" for a daily deck's seed (old or new style), otherwise null.
export const dailyDay = seed => /^daily-(\d{4}-\d\d-\d\d)(-[a-z])?$/.exec(seed)?.[1] ?? null;
