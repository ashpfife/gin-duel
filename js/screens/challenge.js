// Opening a challenge: account links (#/c/<code>), daily challenges
// (#/vs/<game id>) and guest links (#c=<data>).
import { mount, go, replace, navId, stale, loading } from '../shell.js';
import { session } from '../session.js';
import { api } from '../api.js';
import { decodeChallenge, verifyPlayers } from '../share.js';
import { persona } from '../personas.js';
import { acceptChallenge, linkGame, startDaily } from '../games.js';
import { localGames, store } from '../store.js';
import { needAccount } from './auth.js';
import { standingsTable, ranked } from './parts.js';
import { esc, plural, signed, tone, avatarHtml, handChips, summaryOf, rulesHtml, fmtDay, toast, $ } from '../ui.js';

function intro({ level, hands, by, entries, cta, note, watch = false, day = null, listTitle = 'Standings so far', list = entries }) {
  const p = persona(level);
  const lead = entries[0];
  return `
  <section class="panel narrow challenge deco ${p.hue}">
    <p class="eyebrow">${day ? `Daily deal · ${fmtDay(day)}` : 'A challenge'} · ${plural(hands, 'hand')}</p>
    <div class="result-head">${avatarHtml(level, 'lg')}
      <div><h1>${by ? `${esc(by)} challenged you${day ? ' to the daily' : ''}` : 'A fresh deck'}</h1>
        <p class="lede">Play ${day ? 'the same daily deal' : 'this exact deck'} against <b>${esc(p.name)}</b> (${p.difficulty}). Same cards, same bot, so the best decisions win.</p></div>
    </div>
    ${lead ? `<div class="to-beat"><span>Score to beat</span><b class="${tone(lead.total)}">${signed(lead.total)}</b><span class="chips">${handChips(lead.summary)}</span></div>` : ''}
    ${list.length ? `<h3 class="rule-title"><span>${listTitle}</span></h3>${standingsTable(list, { watch })}` : ''}
    <div class="stack">${cta}</div>
    ${note ? `<p class="fine center">${note}</p>` : ''}
    <details class="rules"><summary>How to play</summary>${rulesHtml()}</details>
  </section>`;
}

export async function render(code) {
  const nav = navId();
  if (!session.online) throw new Error('This challenge lives on the Gin Duel server, which isn’t reachable from here.');
  loading('Finding the deck…');
  const ch = await api.get('challenges/' + code);
  if (stale(nav)) return;
  if (ch.game && ch.game.status === 'done') { replace('#/done/' + ch.game.id); return; }
  const cta = ch.game
    ? `<a class="btn primary big" href="#/play/${ch.game.id}">Resume your game</a>`
    : session.user
      ? '<button class="btn primary big" id="accept" type="button">Play this deck</button>'
      : `<button class="btn primary big" id="signin" type="button">Sign in to accept</button>
         <a class="btn ghost" href="#/signup">Create an account</a>`;
  const view = mount(intro({
    level: ch.level, hands: ch.hands, by: ch.creator, entries: ch.entries, cta,
    note: session.user ? 'One attempt per player. Your score joins the standings when you finish.' : 'An account keeps everyone’s scores on this deck in one place.',
  }), { active: 'home' });
  $('#signin', view)?.addEventListener('click', () => needAccount('#/c/' + code));
  $('#accept', view)?.addEventListener('click', async e => {
    e.target.disabled = true;
    try { const g = await acceptChallenge(code); go('#/play/' + g.id); }
    catch (err) { e.target.disabled = false; toast(err.message, 'bad'); }
  });
}

export function renderLink(blob) {
  let data;
  try { data = decodeChallenge(blob); }
  catch { toast('That challenge link looks broken.', 'bad'); replace('#/'); return; }
  const players = verifyPlayers(data.seed, data.numHands, data.players, data.level).filter(p => p.valid);
  const existing = localGames.find(g => g.mode === 'link' && g.seed === data.seed && g.hands === data.numHands && g.level === data.level);
  if (existing) {
    // Seen this deck before: fold in any new names, then pick up where we were.
    const g = linkGame({ ...data, players });
    replace(g.status === 'done' ? '#/done/' + g.id : '#/play/' + g.id);
    return;
  }
  const entries = ranked(players.map(p => ({ name: p.name, total: p.total, summary: summaryOf(p.results) })));
  const view = mount(intro({
    level: data.level, hands: data.numHands, by: entries[0] ? entries[0].name : null, entries, day: data.day,
    cta: '<button class="btn primary big" id="accept" type="button">Play this deck</button><a class="btn ghost" href="#/">Start my own duel instead</a>',
    note: 'This link carries everyone’s moves. Scores are re-checked by replaying them, so they can’t be faked.',
  }), { active: 'home' });
  $('#accept', view).addEventListener('click', () => {
    const g = linkGame({ ...data, players });
    go('#/play/' + g.id);
  });
}

// A daily challenge: someone finished the daily and sent their score.
export async function renderDaily(id) {
  const nav = navId();
  if (!session.online) throw new Error('This challenge lives on the Gin Duel server, which isn’t reachable from here.');
  loading('Finding the deal…');
  const vs = await api.get('daily/vs/' + id);
  if (stale(nav)) return;
  if (vs.host.me) { replace('#/done/' + id); return; }
  // Remember who we're up against, so the table shows their score while we play.
  store.set('vs.' + vs.day, { host: id, name: vs.host.name, total: vs.host.total });
  if (vs.mine && vs.mine.status === 'done') {
    try { await api.post(`daily/vs/${id}/join`); } catch { /* still show the result */ }
    if (!stale(nav)) replace('#/done/' + vs.mine.id);
    return;
  }
  let cta, note;
  if (!vs.playable) {
    cta = '<a class="btn primary big" href="#/daily">Play today’s deal instead</a>';
    note = `The ${fmtDay(vs.day)} deal has closed. You can still challenge ${esc(vs.host.name)} back on today’s.`;
  } else if (vs.mine) {
    cta = '<button class="btn primary big" id="accept" type="button">Finish your game</button>';
    note = 'You’ve already started this deal. Finish it to see who won.';
  } else if (session.user) {
    cta = '<button class="btn primary big" id="accept" type="button">Take the challenge</button>';
    note = 'One attempt, no coaching. Your score goes on the daily leaderboard too.';
  } else {
    cta = `<a class="btn primary big" href="#/signup" id="signup">Make a free account to play</a>
      <button class="btn" id="signin" type="button">I already have an account</button>`;
    note = 'The daily is a ranked deal, so it needs a name on the leaderboard. It takes ten seconds.';
  }
  const view = mount(intro({
    level: vs.level, hands: vs.hands, by: vs.host.name, day: vs.day, cta, note, watch: vs.canWatch,
    entries: [vs.host], list: vs.entries.length > 1 ? vs.entries : [], listTitle: 'Who’s taken it on',
  }), { active: 'home' });
  $('#signin', view)?.addEventListener('click', () => needAccount('#/vs/' + id));
  $('#signup', view)?.addEventListener('click', e => { e.preventDefault(); needAccount('#/vs/' + id, 'signup'); });
  $('#accept', view)?.addEventListener('click', async e => {
    e.target.disabled = true;
    try { const g = await startDaily(vs.day, id); go('#/play/' + g.id); }
    catch (err) { e.target.disabled = false; toast(err.message, 'bad'); }
  });
}
