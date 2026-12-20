// The lobby: today's daily deal, a custom duel, and games in progress.
import { mount, go, navId, stale } from '../shell.js';
import { session } from '../session.js';
import { api } from '../api.js';
import { localGames, settings } from '../store.js';
import { localDay, dailyLevel, DAILY_HANDS } from '../daily.js';
import { PERSONAS, persona } from '../personas.js';
import { listGames, newCustomGame } from '../games.js';
import { esc, plural, signed, tone, avatarHtml, handChips, fmtDay, toast, shareOrCopy, $, $$ } from '../ui.js';

export function gameTitle(g) {
  if (g.mode === 'daily') return `Daily deal · ${fmtDay(g.day)}`;
  if (g.mode === 'link') return `Challenge link · ${persona(g.level).name}`;
  return `${persona(g.level).name} · ${plural(g.hands, 'hand')}`;
}

export function gameRow(g, href) {
  const handNo = Math.min(g.hands, (g.moves || '').split('_').length);
  const right = g.status === 'done'
    ? `<b class="score ${tone(g.total)}">${signed(g.total)}</b>`
    : '<span class="pill">Resume</span>';
  return `<a class="row" href="${href}">
    ${avatarHtml(g.level, 'sm')}
    <span class="row-main"><b>${esc(gameTitle(g))}</b>
      <small>${g.status === 'done' ? `${persona(g.level).difficulty}${g.hints ? ` · coached ×${g.hints}` : ''}` : `Hand ${handNo} of ${g.hands}`}</small></span>
    ${right}
  </a>`;
}

function untilMidnight() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const mins = Math.max(0, Math.round((next - now) / 60000));
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`;
}

function dailyCard(info, day) {
  const level = dailyLevel(day);
  const p = persona(level);
  const g = info.game;
  const ranked = !!session.user;
  let body;
  if (g && g.status === 'done') {
    body = `
      <div class="daily-done">
        <div class="big-score ${tone(g.total)}">${signed(g.total)}</div>
        <div>${info.place ? `<p class="placing">#${info.place} <small>of ${info.of}</small></p>` : ''}
          <div class="chips">${handChips(g.summary)}</div></div>
      </div>
      <div class="actions">
        ${session.user
          ? '<button class="btn primary" id="dailyChallenge" type="button">Challenge a friend</button>'
          : `<a class="btn primary" href="#/done/${g.id}">Challenge a friend</a>`}
        ${session.online ? `<a class="btn" href="#/board/${day}">Leaderboard</a>` : ''}
        <a class="btn ghost" href="#/done/${g.id}">Your result</a>
      </div>
      <p class="fine">Next deal in <span id="countdown">${untilMidnight()}</span>.</p>`;
  } else {
    body = `
      <p class="fine">${ranked
        ? `${info.players ? `${plural(info.players, 'player')} so far today. ` : 'Be the first on the board today. '}One attempt, no coaching.`
        : session.online
          ? 'Playing as a guest: your score stays on this device. <a href="#/login">Sign in</a> to make the leaderboard.'
          : 'A practice daily on this device.'}</p>
      <div class="actions">
        <a class="btn primary big" href="#/daily">${g ? 'Resume today’s deal' : 'Play today’s deal'}</a>
        ${session.online ? `<a class="btn ghost" href="#/board/${day}">Leaderboard</a>` : ''}
      </div>`;
  }
  return `
    <article class="panel daily-card deco">
      <p class="eyebrow">The Daily Deal · ${fmtDay(day, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
      <div class="opponent-line">
        ${avatarHtml(level, 'lg')}
        <div><h2>${esc(p.name)}</h2><p class="muted">${esc(p.difficulty)} · ${plural(DAILY_HANDS, 'hand')} · same deck for everyone</p></div>
      </div>
      ${body}
    </article>`;
}

function customCard() {
  const last = settings.get('lastLevel') || 'medium';
  const lastHands = settings.get('lastHands') || 3;
  return `
    <article class="panel custom-card">
      <p class="eyebrow">Custom Duel</p>
      <h2>Pick your opponent</h2>
      <p class="muted">Play a fresh deck, then send the link. Your friends get the exact same cards against the same bot. Best score wins.</p>
      <form id="customForm" class="stack">
        <div class="opponents" role="radiogroup" aria-label="Opponent">
          ${['easy', 'medium', 'hard'].map(l => {
            const p = PERSONAS[l];
            return `<label class="opp ${p.hue}">
              <input type="radio" name="level" value="${l}" ${l === last ? 'checked' : ''}>
              <span class="opp-card">${avatarHtml(l)}<b>${esc(p.name)}</b><small class="diff">${p.difficulty}</small>
              <span class="opp-blurb">${esc(p.blurb)}</span></span>
            </label>`;
          }).join('')}
        </div>
        <fieldset class="seg" aria-label="Length">
          ${[1, 3, 5].map(n => `<label><input type="radio" name="hands" value="${n}" ${n === lastHands ? 'checked' : ''}><span>${plural(n, 'hand')}</span></label>`).join('')}
        </fieldset>
        <button class="btn primary big" type="submit">Deal the cards</button>
      </form>
    </article>`;
}

export async function render() {
  const id = navId();
  const day = localDay();
  const view = mount(`
    <section class="hero">
      <p class="eyebrow">Gin rummy · one deck · many duelists</p>
      <h1>Same cards. <em>Better play</em> wins.</h1>
      <p class="lede">Play gin rummy against a bot. Everyone who plays a deck gets the same deal and the same bot, so the difference in score comes down to how you played.</p>
    </section>
    <div class="lobby">
      <div id="dailySlot"><article class="panel daily-card deco"><p class="eyebrow">The Daily Deal</p><div class="loading small"><span class="spinner"></span></div></article></div>
      ${customCard()}
    </div>
    <section class="shelf" id="activeShelf" hidden><h3 class="rule-title"><span>Games in progress</span></h3><div class="rows" id="activeRows"></div></section>
    <section class="shelf" id="recentShelf" hidden><h3 class="rule-title"><span>Recent results</span></h3><div class="rows" id="recentRows"></div>
      <a class="more" href="#/me">All your games →</a></section>
    ${!session.online ? `<p class="notice">Accounts, the daily leaderboard and challenge links need the Gin Duel server, which isn’t reachable here, so games are saved on this device.</p>` : ''}
  `, { active: 'home' });

  $('#customForm', view).addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const level = f.get('level'), hands = Number(f.get('hands'));
    settings.set('lastLevel', level);
    settings.set('lastHands', hands);
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const g = await newCustomGame({ level, hands });
      go('#/play/' + g.id);
    } catch (err) {
      btn.disabled = false;
      toast(err.message, 'bad');
    }
  });
  $$('.opp input', view).forEach(i => i.addEventListener('change', () => $$('.opp', view).forEach(l => l.classList.toggle('picked', l.querySelector('input').checked))));
  $$('.opp', view).forEach(l => l.classList.toggle('picked', l.querySelector('input').checked));

  // Daily status
  let info = { game: null, players: 0 };
  try {
    if (session.user) {
      info = await api.get('daily?day=' + day);
      if (info.game && info.game.status === 'done') {
        const b = await api.get('board/daily?day=' + day);
        const mine = b.entries.find(e => e.me);
        info.place = mine ? mine.place : null;
        info.of = b.entries.length;
      }
    } else {
      info.game = localGames.find(g => g.mode === 'daily' && g.day === day);
      if (session.online) info.players = (await api.get('daily?day=' + day)).players;
    }
  } catch { /* show what we have */ }
  if (stale(id)) return;
  $('#dailySlot').innerHTML = dailyCard(info, day);
  $('#dailyChallenge')?.addEventListener('click', () => {
    const g = info.game;
    shareOrCopy({
      title: 'Gin Duel daily challenge',
      text: `I scored ${signed(g.total)} on the Gin Duel daily against ${persona(g.level).name}. Same cards for you. Can you beat me?`,
      url: `${location.href.split('#')[0]}#/vs/${g.id}`,
    }, 'Challenge link copied. Paste it in a text or email.');
  });

  // Game lists
  try {
    const [active, done] = await Promise.all([listGames('active'), listGames('done')]);
    if (stale(id)) return;
    const act = active.filter(g => !(g.mode === 'daily' && g.day === day));
    if (act.length) {
      $('#activeShelf').hidden = false;
      $('#activeRows').innerHTML = act.slice(0, 6).map(g => gameRow(g, '#/play/' + g.id)).join('');
    }
    if (done.length) {
      $('#recentShelf').hidden = false;
      $('#recentRows').innerHTML = done.slice(0, 5).map(g => gameRow(g, '#/done/' + g.id)).join('');
    }
  } catch { /* lists are optional */ }

  const timer = setInterval(() => {
    const el = document.getElementById('countdown');
    if (el) el.textContent = untilMidnight();
  }, 30000);
  return () => clearInterval(timer);
}
