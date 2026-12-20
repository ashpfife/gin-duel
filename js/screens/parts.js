// Pieces shared by the results, challenge and leaderboard screens.
import { esc, signed, tone, handChips } from '../ui.js';

// entries: [{ place, name, total, hints, summary, game, me }]
export function standingsTable(entries, { watch = false, empty = 'No finished games yet.' } = {}) {
  if (!entries.length) return `<p class="empty">${esc(empty)}</p>`;
  return `<ol class="standings">
    ${entries.map(e => `<li class="${e.me ? 'me' : ''} ${e.place <= 3 ? 'p' + e.place : ''}">
      <span class="place">${e.place}</span>
      <span class="who"><b>${esc(e.name)}</b>${e.me ? ' <small>you</small>' : ''}${e.hints ? ` <small class="coached" title="Used the coach ${e.hints}×">coached</small>` : ''}</span>
      <span class="chips">${handChips(e.summary)}</span>
      <b class="total ${tone(e.total)}">${signed(e.total)}</b>
      ${watch && e.game ? `<a class="watch" href="#/watch/${e.game}" title="Watch how ${esc(e.name)} played it">Watch</a>` : '<span class="watch"></span>'}
    </li>`).join('')}
  </ol>`;
}

// Rank a plain list [{name, total, ...}] with shared places for ties.
export function ranked(list) {
  const sorted = list.slice().sort((a, b) => b.total - a.total || (a.hints || 0) - (b.hints || 0));
  let place = 0, prev = null;
  return sorted.map((e, i) => {
    if (e.total !== prev) { place = i + 1; prev = e.total; }
    return { ...e, place };
  });
}
