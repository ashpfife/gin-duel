// Page shell and router. Screens live in js/screens/; each one renders into
// #view and may return a cleanup function (to stop timers) for when we leave.
import { session } from './session.js';
import { settings } from './store.js';
import { applyTextSize } from './ui.js';
import { setRouter, replace, loading, errorScreen, bumpNav } from './shell.js';
import * as home from './screens/home.js';
import * as auth from './screens/auth.js';
import * as play from './screens/play.js';
import * as results from './screens/results.js';
import * as watch from './screens/watch.js';
import * as challenge from './screens/challenge.js';
import * as board from './screens/board.js';
import * as profile from './screens/profile.js';
import * as rules from './screens/rules.js';

const ROUTES = [
  [/^#?\/?$/, () => home.render()],
  [/^#\/login$/, () => auth.render('login')],
  [/^#\/signup$/, () => auth.render('signup')],
  [/^#\/daily$/, () => play.daily()],
  [/^#\/play\/(\w+)$/, id => play.render(id)],
  [/^#\/done\/(\w+)$/, id => results.render(id)],
  [/^#\/watch\/(\w+)(?:\/(\d+))?$/, (id, h) => watch.render(id, Number(h || 0))],
  [/^#\/c\/([a-z0-9]+)$/, code => challenge.render(code)],
  [/^#\/vs\/([a-z0-9]+)$/, id => challenge.renderDaily(id)],
  [/^#c=([A-Za-z0-9_-]+)/, blob => challenge.renderLink(blob)],
  [/^#\/board(?:\/(week|\d{4}-\d{2}-\d{2}))?$/, d => board.render(d)],
  [/^#\/me$/, () => profile.render()],
  [/^#\/rules$/, () => rules.render()],
];

let cleanup = null;

export async function route() {
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  bumpNav();
  const hash = location.hash || '#/';
  for (const [re, fn] of ROUTES) {
    const m = hash.match(re);
    if (m) {
      try {
        const r = await fn(...m.slice(1));
        if (typeof r === 'function') cleanup = r;
      } catch (err) {
        console.error(err);
        errorScreen(err);
      }
      return;
    }
  }
  replace('#/');
}

async function start() {
  applyTextSize(settings.get('big'));
  setRouter(route);
  loading('Taking a seat…');
  await session.init();
  window.addEventListener('hashchange', route);
  route();
}

start();
