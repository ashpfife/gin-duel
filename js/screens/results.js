// After a game: the score, the standings on this deck, and sharing.
import { mount, go, navId, stale, loading } from '../shell.js';
import { session } from '../session.js';
import { api } from '../api.js';
import { settings } from '../store.js';
import { verifyPlayers, encodeChallenge } from '../share.js';
import { persona } from '../personas.js';
import { loadGame, newCustomGame } from '../games.js';
import { play as sfx } from '../sound.js';
import { standingsTable, ranked } from './parts.js';
import {
  esc, signed, tone, avatarHtml, handChips, emojiLine, fmtDay, copyText, shareOrCopy, toast, summaryOf, $,
} from '../ui.js';

const pageUrl = () => location.href.split('#')[0];

function shareTextFor(g, place, of) {
  const p = persona(g.level);
  const head = g.mode === 'daily'
    ? `Gin Duel · Daily ${g.day} vs ${p.name}`
    : `Gin Duel · ${p.name} (${p.difficulty})`;
  const rank = place ? ` · #${place} of ${of}` : '';
  return `${head}\n${emojiLine(g.summary)} ${signed(g.total)}${rank}`;
}

export async function render(id) {
  const nav = navId();
  loading('Tallying the score…');
  const g = await loadGame(id);
  if (stale(nav)) return;
  if (g.status !== 'done') { go('#/play/' + id); return; }
  const p = persona(g.level);

  // Standings on this deck
  let entries = [];
  let shareUrl = null;
  let needName = false;
  let boardLink = null;
  if (g.source === 'server' && g.mode === 'daily') {
    entries = (await api.get('board/daily?day=' + g.day)).entries;
    boardLink = '#/board/' + g.day;
    shareUrl = pageUrl();
  } else if (g.source === 'server' && g.challenge) {
    entries = (await api.get('challenges/' + g.challenge)).entries;
    shareUrl = `${pageUrl()}#/c/${g.challenge}`;
  } else if (g.mode !== 'daily') {
    const name = settings.get('name');
    const rivals = verifyPlayers(g.seed, g.hands, g.rivals || [], g.level).filter(x => x.valid && x.moves !== g.moves);
    const list = rivals.map(r => ({ name: r.name, total: r.total, summary: summaryOf(r.results), moves: r.moves }));
    list.push({ name: name || 'You', total: g.total, summary: g.summary, hints: g.hints, me: true, moves: g.moves });
    entries = ranked(list);
    if (name) {
      shareUrl = `${pageUrl()}#c=${encodeChallenge({ seed: g.seed, numHands: g.hands, level: g.level, players: list.map(e => ({ name: e.me ? name : e.name, moves: e.moves })) })}`;
    } else needName = true;
  }
  if (stale(nav)) return;
  const mine = entries.find(e => e.me);
  const place = mine ? mine.place : null;
  const of = entries.length;
  const others = entries.filter(e => !e.me);

  let headline;
  if (g.mode === 'daily' && place) headline = place === 1 ? `Top of the board today` : `#${place} of ${of} today`;
  else if (others.length) {
    const leader = entries[0];
    headline = place === 1
      ? (others[0].total === g.total ? `Dead even with ${esc(others[0].name)}` : `You lead by ${g.total - others[0].total}`)
      : `${esc(leader.name)} leads by ${leader.total - g.total}`;
  } else headline = g.total > 0 ? `You beat ${esc(p.name)}` : g.total < 0 ? `${esc(p.name)} took this one` : 'All square';

  const isChallengeish = g.mode !== 'daily';
  const view = mount(`
  <section class="panel results deco ${p.hue}">
    <p class="eyebrow">${g.mode === 'daily' ? `Daily deal · ${fmtDay(g.day)}` : g.mode === 'link' ? 'Challenge link' : 'Custom duel'} · vs ${esc(p.name)}</p>
    <div class="result-head">
      ${avatarHtml(g.level, 'lg')}
      <div>
        <h1>${headline}</h1>
        <p class="lede">You finished <b class="${tone(g.total)}">${signed(g.total)}</b> against ${esc(p.name)} (${p.difficulty})${g.hints ? `, with ${g.hints} coach tip${g.hints === 1 ? '' : 's'}` : ''}.</p>
      </div>
    </div>
    <div class="result-hands">${handChips(g.summary)}<span class="big-score ${tone(g.total)}">${signed(g.total)}</span></div>

    ${entries.length && (others.length || g.source === 'server') ? `
      <h3 class="rule-title"><span>${g.mode === 'daily' ? 'Today’s board' : 'Standings on this deck'}</span></h3>
      ${standingsTable(g.mode === 'daily' ? entries.slice(0, 10) : entries, { watch: g.source === 'server' })}
      ${boardLink && entries.length > 10 ? `<a class="more" href="${boardLink}">Full leaderboard →</a>` : ''}` : ''}

    ${isChallengeish ? `
      <div class="share-box">
        <h3>${others.length ? 'Send the updated standings' : 'Challenge someone'}</h3>
        <p class="muted">Whoever opens this link plays the identical deck against ${esc(p.name)}.${g.source === 'local' ? ' Their score gets added to the table, so ask them to send the link back.' : ' Everyone’s score shows up here automatically.'}</p>
        ${needName ? `<form id="nameForm" class="share-row"><input name="n" maxlength="24" placeholder="Your name on the link" required aria-label="Your name">
          <button class="btn primary">Make link</button></form>`
        : `<div class="share-row"><input id="shareUrl" readonly value="${esc(shareUrl)}" aria-label="Challenge link">
          <button class="btn primary" id="copyBtn" type="button">Copy</button>
          <button class="btn" id="shareBtn" type="button">Share…</button></div>`}
      </div>` : `
      <div class="share-box">
        <h3>Share your daily</h3>
        <pre class="share-text" id="shareText">${esc(shareTextFor(g, place, of))}</pre>
        <div class="share-row"><button class="btn primary" id="shareDaily" type="button">Copy result</button></div>
        ${!session.user && session.online ? '<p class="fine">This was a practice deal on this device. <a href="#/login">Sign in</a> to play the ranked daily and join the leaderboard.</p>' : ''}
      </div>`}

    <div class="row-buttons">
      <a class="btn" href="#/watch/${g.id}">Watch your replay</a>
      ${g.mode !== 'daily' ? '<button class="btn" id="rematch" type="button">New deck, same bot</button>' : ''}
      <a class="btn ghost" href="#/">Back to the lobby</a>
    </div>
  </section>`, { active: 'home' });

  if (!sessionStorage.getItem('cheered.' + g.id)) {
    sessionStorage.setItem('cheered.' + g.id, '1');
    sfx(g.total > 0 ? 'win' : g.total < 0 ? 'lose' : 'select');
  }

  $('#copyBtn', view)?.addEventListener('click', () => copyText($('#shareUrl').value, 'Link copied. Send it to your rival.'));
  $('#shareBtn', view)?.addEventListener('click', () => shareOrCopy({
    title: 'Gin Duel challenge', text: `${shareTextFor(g, null, null)}\nSame deck, same bot. Can you beat me?`, url: shareUrl,
  }));
  $('#shareDaily', view)?.addEventListener('click', () => copyText(`${shareTextFor(g, place, of)}\n${shareUrl || pageUrl()}`, 'Result copied.'));
  $('#nameForm', view)?.addEventListener('submit', e => {
    e.preventDefault();
    const n = e.target.n.value.trim().slice(0, 24);
    if (!n) return;
    settings.set('name', n);
    render(id);
  });
  $('#rematch', view)?.addEventListener('click', async e => {
    e.target.disabled = true;
    try { const ng = await newCustomGame({ level: g.level === 'classic' ? 'medium' : g.level, hands: g.hands }); go('#/play/' + ng.id); }
    catch (err) { e.target.disabled = false; toast(err.message, 'bad'); }
  });
}
