// Profile: stats, achievements, history and settings.
import { mount, go, navId, stale, loading } from '../shell.js';
import { session } from '../session.js';
import { api } from '../api.js';
import { settings, localGames } from '../store.js';
import { computeStats, achievements, dailyStreak, bestStreak } from '../stats.js';
import { localDay } from '../daily.js';
import { PERSONAS } from '../personas.js';
import { listGames } from '../games.js';
import { gameRow } from './home.js';
import { esc, signed, tone, avatarHtml, userBadge, fmtDate, toast, applyTextSize, $, $$ } from '../ui.js';

const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function tile(label, value, cls = '') {
  return `<div class="tile ${cls}"><b>${value}</b><span>${label}</span></div>`;
}

export async function render() {
  const nav = navId();
  loading('Opening the ledger…');
  let stats, games;
  if (session.user) {
    const [s, g] = await Promise.all([api.get('stats'), listGames('done')]);
    stats = s.stats;
    games = g;
  } else {
    games = localGames.list('done');
    stats = computeStats(games);
  }
  if (stale(nav)) return;
  const today = localDay();
  const streak = dailyStreak(stats.dailyDays, today);
  const longest = bestStreak(stats.dailyDays);
  const ach = achievements(stats);
  const earned = ach.filter(a => a.earned).length;
  const u = session.user;
  const name = u ? u.name : (settings.get('name') || 'Guest');

  const view = mount(`
  <section class="panel profile deco">
    <div class="profile-head">
      ${userBadge(name, 'lg')}
      <div><p class="eyebrow">${u ? `Member since ${fmtDate(u.created)}` : 'Playing as a guest on this device'}</p>
        <h1>${esc(name)}</h1>
        ${u ? '' : session.online ? '<p class="lede"><a href="#/signup">Create an account</a> to save games across devices and join the daily leaderboard. Games you play as a guest stay on this device.</p>' : ''}
      </div>
      ${u ? '<button class="btn ghost" id="signOut" type="button">Sign out</button>' : session.online ? '<a class="btn primary" href="#/login">Sign in</a>' : ''}
    </div>

    <div class="tiles">
      ${tile('Games', stats.games)}
      ${tile('Win rate', stats.games ? pct(stats.wins, stats.games) + '%' : '–')}
      ${tile('Net points', signed(stats.points), tone(stats.points))}
      ${tile('Best game', stats.best == null ? '–' : signed(stats.best), stats.best == null ? '' : tone(stats.best))}
      ${tile('Gins', stats.gins)}
      ${tile('Undercuts', stats.undercuts)}
      ${tile('Daily streak', streak + (streak ? ' 🔥' : ''))}
      ${tile('Longest streak', longest)}
    </div>

    <h3 class="rule-title"><span>Against each bot</span></h3>
    <div class="versus">
      ${['easy', 'medium', 'hard'].map(l => {
        const b = stats.byLevel[l];
        const p = PERSONAS[l];
        return `<div class="vs-row">${avatarHtml(l, 'sm')}<span class="vs-name"><b>${esc(p.name)}</b><small>${p.difficulty}</small></span>
          <span class="bar" role="img" aria-label="${pct(b.wins, b.games)}% wins"><span style="width:${pct(b.wins, b.games)}%"></span></span>
          <span class="vs-num">${b.wins}–${b.games - b.wins}</span></div>`;
      }).join('')}
    </div>

    <h3 class="rule-title"><span>Achievements · ${earned} of ${ach.length}</span></h3>
    <div class="badges">
      ${ach.map(a => `<div class="badge ${a.earned ? 'earned' : ''}" title="${esc(a.desc)}">
        <span class="badge-icon"><i>${esc(a.icon)}</i></span><b>${esc(a.name)}</b><small>${esc(a.desc)}</small></div>`).join('')}
    </div>

    <h3 class="rule-title"><span>Your games</span></h3>
    <div class="rows">${games.length ? games.slice(0, 40).map(g => gameRow(g, '#/done/' + g.id)).join('') : '<p class="empty">No finished games yet. <a href="#/">Deal one</a>.</p>'}</div>

    <h3 class="rule-title"><span>Settings</span></h3>
    <form class="settings" id="settings">
      <label class="switch"><input type="checkbox" name="sound" ${settings.get('sound') ? 'checked' : ''}><span>Sound effects</span></label>
      <label class="switch"><input type="checkbox" name="big" ${settings.get('big') ? 'checked' : ''}><span>Larger text and cards</span></label>
      <div class="field"><span>Bot speed</span>
        <div class="seg" role="radiogroup" aria-label="Bot speed">
        ${['relaxed', 'normal', 'fast'].map(s => `<label><input type="radio" name="speed" value="${s}" ${settings.get('speed') === s ? 'checked' : ''}><span>${s}</span></label>`).join('')}
        </div></div>
      ${u ? '' : `<label class="field"><span>Name on guest challenge links</span><input name="name" maxlength="24" value="${esc(settings.get('name'))}" placeholder="Your name"></label>`}
    </form>
  </section>`, { active: 'me' });

  $('#signOut', view)?.addEventListener('click', async () => {
    await session.signOut();
    toast('Signed out.');
    go('#/');
  });
  const form = $('#settings', view);
  form.addEventListener('change', () => {
    settings.set('sound', form.sound.checked);
    settings.set('big', form.big.checked);
    applyTextSize(form.big.checked);
    settings.set('speed', form.speed.value);
    if (form.name) settings.set('name', form.name.value.trim().slice(0, 24));
    toast('Saved.');
  });
  $$('.badge.earned', view).forEach((b, i) => b.style.setProperty('--i', i));
}
