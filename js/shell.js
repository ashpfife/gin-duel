// Page shell: header, mounting screens, navigation helpers.
import { session } from './session.js';
import { esc, userBadge, applyTextSize, toast, $ } from './ui.js';
import { settings } from './store.js';

let router = () => {};
export const setRouter = fn => { router = fn; };

// Bumped on every navigation, so a screen still loading data can tell that
// the player has moved on and skip drawing.
let nav = 0;
export const bumpNav = () => ++nav;
export const navId = () => nav;
export const stale = id => id !== nav;

export function go(hash) {
  if (location.hash === hash) router();
  else location.hash = hash;
}

// Change the address without adding a history entry, and render it.
export function replace(hash) {
  history.replaceState(null, '', hash.startsWith('#') ? hash : '#' + hash);
  router();
}

// Change the address only (no re-render).
export function setAddress(hash) {
  history.replaceState(null, '', hash);
}

export function header(active = '') {
  const u = session.user;
  const link = (href, label, key) => `<a href="${href}" class="${active === key ? 'on' : ''}">${label}</a>`;
  return `<header class="masthead">
    <a class="wordmark" href="#/" aria-label="Gin Duel home">
      <span class="wm-suit">♠</span><span class="wm-text">Gin<em>Duel</em></span><span class="wm-suit red">♦</span>
    </a>
    <nav class="mainnav" aria-label="Main">
      ${link('#/', 'Play', 'home')}
      ${link('#/board', 'Leaderboard', 'board')}
      ${link('#/rules', 'Rules', 'rules')}
    </nav>
    <button type="button" class="btn ghost textsize" id="textSize" aria-pressed="${settings.get('big') ? 'true' : 'false'}"
      title="${settings.get('big') ? 'Normal text size' : 'Larger text and cards'}">A<small>A</small></button>
    ${u
      ? `<a class="userchip ${active === 'me' ? 'on' : ''}" href="#/me">${userBadge(u.name, 'sm')}<span>${esc(u.name)}</span></a>`
      : `<a class="userchip guest ${active === 'me' ? 'on' : ''}" href="${session.online ? '#/login' : '#/me'}">${session.online ? 'Sign in' : 'Guest'}</a>`}
  </header>`;
}

export function mount(html, { active = '', bare = false, keepScroll = false } = {}) {
  const app = document.getElementById('app');
  app.innerHTML = `${bare ? '' : header(active)}<main id="view" class="view">${html}</main>`;
  $('#textSize')?.addEventListener('click', e => {
    const big = !settings.get('big');
    settings.set('big', big);
    applyTextSize(big);
    e.currentTarget.setAttribute('aria-pressed', String(big));
    toast(big ? 'Larger text is on.' : 'Normal text size.');
  });
  if (!keepScroll) window.scrollTo(0, 0);
  return $('#view');
}

export function loading(msg = 'Shuffling…') {
  mount(`<div class="loading"><span class="spinner" aria-hidden="true"></span><p>${esc(msg)}</p></div>`);
}

export function errorScreen(err, { back = '#/' } = {}) {
  mount(`<section class="panel narrow center">
    <p class="eyebrow">Misdeal</p>
    <h1>Something went wrong</h1>
    <p class="lede">${esc(err && err.message || err)}</p>
    <a class="btn primary" href="${back}">Back</a>
  </section>`);
}

