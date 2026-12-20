// Leaderboards: the daily deal (any day) and the last seven days.
import { mount, navId, stale, loading } from '../shell.js';
import { session } from '../session.js';
import { api } from '../api.js';
import { localDay, shiftDay, dailyLevel, DAILY_HANDS } from '../daily.js';
import { persona } from '../personas.js';
import { standingsTable } from './parts.js';
import { esc, signed, tone, plural, avatarHtml, fmtDay } from '../ui.js';

function tabs(active, day) {
  return `<div class="tabs" role="tablist">
    <a role="tab" href="#/board/${day}" class="${active === 'daily' ? 'on' : ''}">Daily</a>
    <a role="tab" href="#/board/week" class="${active === 'week' ? 'on' : ''}">Last 7 days</a>
  </div>`;
}

export async function render(which) {
  const nav = navId();
  if (!session.online) {
    mount(`<section class="panel narrow center"><p class="eyebrow">Leaderboard</p><h1>Offline here</h1>
      <p class="lede">The leaderboard lives on the Gin Duel server, which isn’t reachable from this copy of the game.</p>
      <a class="btn primary" href="#/">Back to the table</a></section>`, { active: 'board' });
    return;
  }
  const today = localDay();
  loading('Reading the board…');

  if (which === 'week') {
    const b = await api.get('board/week?day=' + today);
    if (stale(nav)) return;
    mount(`<section class="panel board deco">
      ${tabs('week', today)}
      <p class="eyebrow">${fmtDay(b.start)} – ${fmtDay(b.end)}</p>
      <h1>The week’s sharpest</h1>
      <p class="lede">Total score across every daily deal in the last seven days. Play more days to climb.</p>
      ${b.entries.length ? `<ol class="standings week">${b.entries.map(e => `<li class="${e.me ? 'me' : ''} ${e.place <= 3 ? 'p' + e.place : ''}">
        <span class="place">${e.place}</span>
        <span class="who"><b>${esc(e.name)}</b>${e.me ? ' <small>you</small>' : ''}</span>
        <span class="meta">${plural(e.days, 'day')} · best ${signed(e.best)}</span>
        <b class="total ${tone(e.total)}">${signed(e.total)}</b></li>`).join('')}</ol>`
        : '<p class="empty">Nobody has played a daily this week yet.</p>'}
    </section>`, { active: 'board' });
    return;
  }

  const day = which || today;
  const b = await api.get('board/daily?day=' + day);
  if (stale(nav)) return;
  const p = persona(dailyLevel(day));
  const isToday = day === today;
  const canPlay = isToday && (!b.myStatus || b.myStatus === 'active');
  mount(`<section class="panel board deco ${p.hue}">
    ${tabs('daily', today)}
    <div class="day-nav">
      <a class="btn tiny" href="#/board/${shiftDay(day, -1)}" aria-label="Previous day">‹</a>
      <p class="eyebrow">${fmtDay(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</p>
      ${day < today ? `<a class="btn tiny" href="#/board/${shiftDay(day, 1)}" aria-label="Next day">›</a>` : '<span class="btn tiny disabled" aria-hidden="true">›</span>'}
    </div>
    <div class="result-head">${avatarHtml(p.level, 'lg')}
      <div><h1>${isToday ? 'Today’s board' : 'Daily board'}</h1>
      <p class="lede">${plural(DAILY_HANDS, 'hand')} against <b>${esc(p.name)}</b> (${p.difficulty}). ${plural(b.entries.length, 'player')}.</p></div>
    </div>
    ${canPlay ? `<p class="callout">${session.user ? `You haven’t finished today’s deal. <a class="btn primary" href="#/daily">${b.myStatus ? 'Resume' : 'Play now'}</a>` : `<a href="#/login">Sign in</a> to play the ranked daily.`}</p>` : ''}
    ${!b.canWatch && b.entries.length ? '<p class="fine">Replays unlock once you’ve played this deal (or the day is over everywhere).</p>' : ''}
    ${standingsTable(b.entries, { watch: b.canWatch, empty: isToday ? 'Nobody has finished today’s deal yet. Be the first.' : 'Nobody played this day.' })}
  </section>`, { active: 'board' });
}
