// Opening a challenge: account links (#/c/<code>) and guest links (#c=<data>).
import { mount, go, replace, navId, stale, loading } from '../shell.js';
import { session } from '../session.js';
import { api } from '../api.js';
import { decodeChallenge, verifyPlayers } from '../share.js';
import { persona } from '../personas.js';
import { acceptChallenge, linkGame } from '../games.js';
import { localGames } from '../store.js';
import { needAccount } from './auth.js';
import { standingsTable, ranked } from './parts.js';
import { esc, plural, signed, avatarHtml, summaryOf, rulesHtml, toast, $ } from '../ui.js';

function intro({ level, hands, by, entries, cta, note, watch = false }) {
  const p = persona(level);
  const lead = entries[0];
  return `
  <section class="panel narrow challenge deco ${p.hue}">
    <p class="eyebrow">A challenge · ${plural(hands, 'hand')}</p>
    <div class="result-head">${avatarHtml(level, 'lg')}
      <div><h1>${by ? `${esc(by)} challenged you` : 'A fresh deck'}</h1>
        <p class="lede">Play this exact deck against <b>${esc(p.name)}</b> (${p.difficulty}). Same deal, same bot, so the best decisions win.${lead ? ` The score to beat is <b>${signed(lead.total)}</b>.` : ''}</p></div>
    </div>
    ${entries.length ? `<h3 class="rule-title"><span>Standings so far</span></h3>${standingsTable(entries, { watch })}` : ''}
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
    level: data.level, hands: data.numHands, by: entries[0] ? entries[0].name : null, entries,
    cta: '<button class="btn primary big" id="accept" type="button">Play this deck</button><a class="btn ghost" href="#/">Start my own duel instead</a>',
    note: 'This link carries everyone’s moves. Scores are re-checked by replaying them, so they can’t be faked.',
  }), { active: 'home' });
  $('#accept', view).addEventListener('click', () => {
    const g = linkGame({ ...data, players });
    go('#/play/' + g.id);
  });
}
