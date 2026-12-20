// Replay viewer: step through a finished game move by move, both hands face up.
import { mount, navId, stale, loading, setAddress } from '../shell.js';
import { session } from '../session.js';
import { settings } from '../store.js';
import { label } from '../cards.js';
import { analyze } from '../melds.js';
import { Hand, replay } from '../engine.js';
import { persona } from '../personas.js';
import { loadGame } from '../games.js';
import {
  esc, signed, tone, cardHtml, groupsHtml, avatarHtml, userBadge, resultSentence, $, $$,
} from '../ui.js';

// Build one frame per move for hand `hi`.
function framesFor(game, hi, played) {
  const start = new Hand(game.seed, hi, game.level);
  let hands = { player: start.hands.player.slice(), bot: start.hands.bot.slice() };
  let pile = start.discardPile.slice();
  let stock = start.stock.length;
  const frames = [{ hands, pile, stock, caption: `Hand ${hi + 1}: the deal. ${start.starter === 'player' ? 'Player' : 'Bot'} goes first.`, moved: null }];
  for (const ev of played.events) {
    hands = { player: hands.player.slice(), bot: hands.bot.slice() };
    pile = pile.slice();
    let caption;
    if (ev.type === 'draw') {
      if (ev.source === 'discard') pile.pop(); else stock--;
      hands[ev.who].push(ev.card);
      caption = `${ev.who === 'player' ? 'P' : 'B'}|${ev.source === 'discard' ? `took the ${label(ev.card)} from the discard pile` : `drew the ${label(ev.card)} from the stock`}.`;
    } else {
      hands[ev.who] = hands[ev.who].filter(c => c !== ev.card);
      pile.push(ev.card);
      caption = `${ev.who === 'player' ? 'P' : 'B'}|${ev.knock ? `knocked, discarding the ${label(ev.card)}` : `discarded the ${label(ev.card)}`}.`;
    }
    frames.push({ hands, pile, stock, caption, moved: ev });
  }
  return frames;
}

let W = null;

export async function render(id, handIndex = 0) {
  const nav = navId();
  loading('Rewinding the tape…');
  const game = await loadGame(id);
  if (stale(nav)) return;
  if (game.status !== 'done') throw new Error('That game is still being played.');
  const r = replay(game.seed, game.hands, game.moves, game.level, { keepHands: true });
  const who = game.player || (session.user ? session.user.name : settings.get('name') || 'You');
  W = { game, r, who, hi: Math.min(handIndex, game.hands - 1), step: 0, playing: false, timer: null, p: persona(game.level) };
  W.frames = framesFor(game, W.hi, r.hands[W.hi]);
  draw();
  const onKey = e => {
    if (!W || /input|textarea/i.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); stepTo(W.step + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stepTo(W.step - 1); }
    else if (e.key === ' ') { e.preventDefault(); toggle(); }
  };
  document.addEventListener('keydown', onKey);
  return () => { if (W) clearInterval(W.timer); document.removeEventListener('keydown', onKey); W = null; };
}

function stepTo(n) {
  if (!W) return;
  W.step = Math.max(0, Math.min(W.frames.length - 1, n));
  if (W.step === W.frames.length - 1) stop();
  draw();
}

function stop() { if (W) { W.playing = false; clearInterval(W.timer); } }
function toggle() {
  if (!W) return;
  if (W.playing) { stop(); draw(); return; }
  if (W.step >= W.frames.length - 1) W.step = 0;
  W.playing = true;
  W.timer = setInterval(() => stepTo(W.step + 1), 900);
  draw();
}

function setHand(i) {
  stop();
  W.hi = i;
  W.step = 0;
  W.frames = framesFor(W.game, i, W.r.hands[i]);
  setAddress(`#/watch/${W.game.id}/${i}`);
  draw();
}

function draw() {
  const { game, r, hi, step, frames, p, who } = W;
  const f = frames[step];
  const last = step === frames.length - 1;
  const res = r.results[hi];
  const moved = f.moved;
  const [actor, text] = f.caption.includes('|') ? f.caption.split('|') : [null, f.caption];
  const caption = actor ? `${actor === 'P' ? esc(who) : esc(p.name)} ${esc(text)}` : esc(text);
  const side = (whoKey, name, avatar) => {
    const a = analyze(f.hands[whoKey]);
    return `<div class="replay-seat">
      <div class="reveal-head">${avatar}<b>${esc(name)}</b><span>Deadwood ${a.deadwood}</span></div>
      <div class="hand small">${groupsHtml(a, { tag: 'span', cardCls: c => (moved && moved.who === whoKey && moved.type === 'draw' && moved.card === c ? 'new' : '') })}</div>
    </div>`;
  };
  const view = mount(`
  <section class="panel replay deco ${p.hue}">
    <header class="game-bar">
      <a class="back" href="#/done/${game.id}">← Result</a>
      <div class="chips"><span class="chip">Replay · ${esc(who)} vs ${esc(p.name)}</span>
        <span class="chip ${tone(r.total)}">Final ${signed(r.total)}</span></div>
    </header>
    <div class="tabs hands-tabs" role="tablist">
      ${r.results.map((x, i) => `<button type="button" role="tab" class="${i === hi ? 'on' : ''}" data-hand="${i}">Hand ${i + 1} <b class="${tone(x.playerScore)}">${signed(x.playerScore)}</b></button>`).join('')}
    </div>
    ${side('bot', p.name, avatarHtml(game.level, 'xs'))}
    <div class="felt mini">
      <div class="pile"><span class="stock-count">Stock · ${f.stock}</span></div>
      <div class="pile discard">${f.pile.length ? cardHtml(f.pile.at(-1), { tag: 'span', cls: moved && moved.type === 'discard' ? 'landed' : '' }) : '<div class="card empty"></div>'}</div>
    </div>
    ${side('player', who, userBadge(who, 'xs'))}
    <p class="status yours">${last ? `<b>${esc(resultSentence(res, p.name, who))}</b> <span class="${tone(res.playerScore)}">${signed(res.playerScore)}</span>` : caption}</p>
    <div class="transport">
      <button type="button" class="btn tiny" data-go="0" aria-label="Start">⏮</button>
      <button type="button" class="btn tiny" data-go="${step - 1}" aria-label="Back one move">◀</button>
      <button type="button" class="btn primary" id="playBtn">${W.playing ? 'Pause' : last ? 'Replay' : 'Play'}</button>
      <button type="button" class="btn tiny" data-go="${step + 1}" aria-label="Forward one move">▶</button>
      <button type="button" class="btn tiny" data-go="${frames.length - 1}" aria-label="End of hand">⏭</button>
      <input type="range" min="0" max="${frames.length - 1}" value="${step}" id="scrub" aria-label="Move ${step} of ${frames.length - 1}">
      <small class="muted">${step}/${frames.length - 1}</small>
    </div>
  </section>`, { active: '', keepScroll: true });
  $$('[data-go]', view).forEach(b => b.addEventListener('click', () => { stop(); stepTo(Number(b.dataset.go)); }));
  $$('[data-hand]', view).forEach(b => b.addEventListener('click', () => setHand(Number(b.dataset.hand))));
  $('#playBtn', view).addEventListener('click', toggle);
  $('#scrub', view).addEventListener('input', e => { stop(); stepTo(Number(e.target.value)); });
}
