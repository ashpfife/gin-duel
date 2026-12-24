// The daily deck. Each day has several candidate decks, and SALTS says which
// one to use, picked in advance by tools/curate-daily.js: every hand can be
// won, and careful play is rewarded. Days outside the table use deck "a".
const FIRST_DAY = '2026-12-24';
const SALTS = [ // 2026-12-24 to 2027-12-31
  'ciiajfelihecicbabjbfhibhjgbigdajfihlgkcdjbflifigbbhaceafgflclbbfgallhibbkbhjabbdhdfcbgggdfdff',
  'icddigddcidkjdhiiacjcaiaiefabikajkhbhhdbjfdaflbfaeecgbhgbkacbdilgagjhagfddkahlcikjfjcbcagaeak',
  'afdfaglgialegjejgjlcbiihkhalkedgajjefldjgjglkeedlejedihcgajfkjhlakjjjfecdlafgjkallgfjiihkfhej',
  'ajaghbbdjcbhhbjffeikfigjilfkghldcdejfglghbfhjleacedcledkkahikkeakibaikglcjbfafbbkabajbldegkbk',
  'h',
].join('');

const pad = n => String(n).padStart(2, '0');
export const dayName = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const dayNumber = day => Date.parse(`${day}T00:00:00Z`) / 86400000;

export const dailySeedWith = (day, salt) => `daily-${day}-${salt}`;
export const dailySeed = day => dailySeedWith(day, SALTS[dayNumber(day) - dayNumber(FIRST_DAY)] ?? 'a');

// "2026-12-24" for a daily deck's seed (old or new style), otherwise null.
export const dailyDay = seed => /^daily-(\d{4}-\d\d-\d\d)(-[a-z])?$/.exec(seed)?.[1] ?? null;
