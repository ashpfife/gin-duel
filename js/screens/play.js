// The table: one game in progress against a bot.
import { mount, go, replace, navId, stale, loading } from '../shell.js';
import { session } from '../session.js';
import { api } from '../api.js';
import { settings, store } from '../store.js';
import { label, isRed } from '../cards.js';
import { analyze } from '../melds.js';
import { restoreMatch, KNOCK_LIMIT } from '../engine.js';
import { verifyPlayers } from '../share.js';
import { localDay } from '../daily.js';
import { persona } from '../personas.js';
import { loadGame, startDaily, saveMoves, finishGame } from '../games.js';
import { play as sfx } from '../sound.js';
import {
  esc, signed, plural, tone, cardHtml, backHtml, groupsHtml, avatarHtml, userBadge,
  resultSentence, toast, celebrate, $, $$,
} from '../ui.js';

const SPEED = { relaxed: 1.5, normal: 1, fast: 0.45 };
// The bot's turn, slow enough to follow: think, draw (the card flies over), look, discard (it flies to the pile).
const BOT_DRAW_DELAY = 900;
const BOT_DISCARD_DELAY = 1500;
const BOT_KNOCK_HOLD = 1500; // when the bot knocks, let you see it before the score comes up

let S = null; // the game on the table
let timers = [];
const later = (fn, ms) => { const t = setTimeout(fn, ms * (SPEED[settings.get('speed')] || 1)); timers.push(t); return t; };
const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };

export async function daily() {
  loading('Dealing today’s cards…');
  const g = await startDaily(localDay());
  replace(g.status === 'done' ? '#/done/' + g.id : '#/play/' + g.id);
}

export async function render(id) {
  const nav = navId();
  loading('Shuffling…');
  const game = await loadGame(id);
  if (stale(nav)) return;
  if (game.status === 'done') { replace('#/done/' + id); return; }

  let match;
  try { match = restoreMatch(game.seed, game.hands, game.moves || '', game.level); }
  catch { match = restoreMatch(game.seed, game.hands, '', game.level); game.moves = ''; }

  S = {
    game, match, nav, selected: null, sort: settings.get('sort'), message: '', botBusy: false,
    hints: game.hints || 0, suggestion: null, hintedAt: null, saved: game.moves || '', target: null,
    p: persona(game.level), name: session.user ? session.user.name : (settings.get('name') || 'You'),
    finishing: false,
  };
  S.message = openingMessage();
  draw({ first: true });
  if (match.hand.phase !== 'over' && match.hand.turn === 'bot') scheduleBot();
  loadTarget();

  const onKey = e => keys(e);
  document.addEventListener('keydown', onKey);
  return () => { clearTimers(); dropFlyers(); document.removeEventListener('keydown', onKey); S = null; };
}

// The score to beat, shown in the top bar.
async function loadTarget() {
  const { game } = S;
  const nav = S.nav;
  try {
    let entries = [];
    if (game.mode === 'link') {
      entries = verifyPlayers(game.seed, game.hands, game.rivals || [], game.level).filter(p => p.valid)
        .map(p => ({ name: p.name, total: p.total }));
    } else if (game.source === 'server' && game.mode === 'daily') {
      // Answering someone's daily challenge: their score is the one to beat.
      const vs = store.get('vs.' + game.day);
      entries = vs ? [{ name: vs.name, total: vs.total }] : (await api.get('board/daily?day=' + game.day)).entries;
    } else if (game.source === 'server' && game.challenge) {
      entries = (await api.get('challenges/' + game.challenge)).entries;
    }
    if (stale(nav) || !S) return;
    const best = entries.filter(e => !e.me).sort((a, b) => b.total - a.total)[0];
    if (best) { S.target = best; draw(); }
  } catch { /* optional */ }
}

function openingMessage() {
  const h = S.match.hand;
  const last = h.events.at(-1);
  if (h.phase === 'over') return 'Hand over.';
  if (last) {
    return last.who === 'bot' && last.type === 'discard'
      ? `${S.p.name} threw away the ${label(last.card)}. Your turn.`
      : h.phase === 'discard' ? 'Choose a card to discard.' : 'Your turn: draw a card.';
  }
  return h.starter === 'player'
    ? `Hand ${h.index + 1}: you go first. Draw from the stock or take the ${label(h.discardTop)}.`
    : `Hand ${h.index + 1}: ${S.p.name} goes first.`;
}

function persist() {
  const moves = S.match.liveLog;
  if (moves === S.saved && S.hints === S.game.hints) return;
  S.saved = moves;
  saveMoves(S.game, moves, S.hints).then(ok => {
    if (!ok && S) toast('Couldn’t save that move to the server. It’s kept on this device and will retry.', 'bad');
  });
}

// ---------------------------------------------------------------- bot
function scheduleBot() {
  const h = S.match.hand;
  S.botBusy = true;
  S.suggestion = null;
  S.message = `${S.p.name} is thinking…`;
  draw();
  later(() => {
    if (!S) return;
    const from = { stock: rectOf('#stock .stack-depth'), discard: rectOf('#discardTop') };
    const card = h.botDraw();
    const fromPile = h.events.at(-1).source === 'discard';
    S.message = fromPile ? `${S.p.name} picked up the ${label(card)}.` : `${S.p.name} drew from the deck.`;
    sfx('draw');
    draw({ botDrew: fromPile ? 'pile' : 'stock' });
    const src = fromPile ? from.discard : from.stock;
    fly(fromPile ? cardHtml(card, { tag: 'span' }) : backHtml(), src, botSpot(), src?.width, 1, 0.42, 600);
    later(() => {
      if (!S) return;
      const start = botSpot();
      const { card: out, knock } = h.botDiscard();
      S.botBusy = false;
      const over = h.phase === 'over';
      if (over) {
        S.message = knock ? `${S.p.name} knocks with the ${label(out)}!` : 'The stock ran out.';
        sfx(knock ? 'knock' : 'discard');
        S.holdModal = true;
      } else {
        S.message = `${S.p.name} threw away the ${label(out)}. Your turn.`;
        sfx('discard');
      }
      persist();
      draw();
      const top = document.getElementById('discardTop');
      const to = rectOf(top) || rectOf('.pile.discard .card');
      if (over && knock) {
        // A knock card is laid down, not discarded: it lands on the pile and stays in view until the score comes up.
        fly(cardHtml(out, { tag: 'span' }), start, to, to?.width, 0.42, 1, 650, true);
      } else if (top) {
        top.style.visibility = 'hidden';
        fly(cardHtml(out, { tag: 'span' }), start, to, to?.width, 0.42, 1, 650).then(() => { top.style.visibility = ''; });
      }
      if (over) {
        later(() => {
          if (!S) return;
          dropFlyers();
          S.holdModal = false;
          draw();
          handEndSound();
        }, BOT_KNOCK_HOLD);
      }
    }, BOT_DISCARD_DELAY);
  }, BOT_DRAW_DELAY);
}

// What the bot did on its last turn in this hand, from the hand's own record (so it survives a reload).
function botMoves(h) {
  let drew = -1, threw = -1;
  h.events.forEach((e, i) => { if (e.who === 'bot') { if (e.type === 'draw') drew = i; else if (e.type === 'discard') threw = i; } });
  if (drew < 0) return null;
  const d = h.events[drew], t = threw > drew ? h.events[threw] : null;
  return { took: d.source === 'discard' ? d.card : null, threw: t ? t.card : null, knock: !!t?.knock };
}

const chipCard = c => `<span class="chipcard ${isRed(c) ? 'red' : ''}">${label(c)}</span>`;
const DOTS = '<span class="thinking" aria-hidden="true"><i></i><i></i><i></i></span>';

function botMoveHtml(h, busy) {
  const mv = botMoves(h);
  if (busy && (!mv || mv.threw != null)) return `<div class="bot-move"><span class="mv">Thinking ${DOTS}</span></div>`;
  if (!mv) return '';
  return `<div class="bot-move" aria-label="${esc(S.p.name)}’s last move">
    <span class="mv">${mv.took != null ? `Picked up ${chipCard(mv.took)}` : 'Drew from the deck'}</span>
    <span class="mv">${mv.threw != null ? `${mv.knock ? 'Knocked with' : 'Threw away'} ${chipCard(mv.threw)}` : DOTS}</span>
  </div>`;
}

// A card gliding across the table, so you can see where the bot's cards come from and go.
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
function rectOf(target) {
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  const r = el?.getBoundingClientRect();
  return r && r.width ? r : null;
}
const botSpot = () => rectOf('.bot-seat .fan') || rectOf('.bot-seat .medallion');
const dropFlyers = () => document.querySelectorAll('.flyer').forEach(el => el.remove());
function fly(html, from, to, width, s0, s1, ms, keep = false) {
  if (!from || !to || !width) return Promise.resolve();
  if (reduceMotion.matches && !keep) return Promise.resolve();
  if (reduceMotion.matches) ms = 1;
  const el = document.createElement('div');
  el.className = 'flyer';
  el.innerHTML = html;
  el.firstElementChild.style.setProperty('--w', `${width}px`);
  const fx = from.left + from.width / 2, fy = from.top + from.height / 2;
  const tx = to.left + to.width / 2, ty = to.top + to.height / 2;
  el.style.left = `${fx - width / 2}px`;
  el.style.top = `${fy - width * 0.71}px`;
  document.body.appendChild(el);
  const dx = tx - fx, dy = ty - fy;
  const anim = el.animate([
    { transform: `translate(0, 0) rotate(0deg) scale(${s0})` },
    { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 28}px) rotate(-7deg) scale(${(s0 + s1) / 2 + 0.08})`, offset: 0.5 },
    { transform: `translate(${dx}px, ${dy}px) rotate(${keep ? 8 : 0}deg) scale(${s1})` },
  ], { duration: ms * (SPEED[settings.get('speed')] || 1), easing: 'cubic-bezier(.35, .7, .25, 1)', fill: 'forwards' });
  return anim.finished.catch(() => {}).then(() => { if (!keep) el.remove(); });
}

function handEndSound() {
  const r = S.match.hand.result;
  if (r.winner === 'player') later(() => celebrate(r.type === 'gin' ? 1.6 : r.type === 'undercut' ? 1.2 : .7), 150);
  later(() => sfx(r.type === 'gin' && r.winner === 'player' ? 'gin' : r.playerScore > 0 ? 'win' : r.playerScore < 0 ? 'lose' : 'discard'), 250);
}

// ---------------------------------------------------------------- player
const myTurn = () => S && !S.botBusy && S.match.hand.turn === 'player' && S.match.hand.phase !== 'over';

function onDraw(source) {
  const h = S.match.hand;
  if (!myTurn() || h.phase !== 'draw') return;
  if (source === 'discard' && !h.discardPile.length) return;
  const c = h.draw(source);
  S.selected = null;
  S.suggestion = null;
  S.message = source === 'discard'
    ? `You took the ${label(c)}. Now discard a card (not the ${label(c)}).`
    : `You drew the ${label(c)}. Now choose a card to discard.`;
  sfx('draw');
  persist();
  draw();
}

function onCard(c) {
  const h = S.match.hand;
  if (!myTurn() || h.phase !== 'discard') return;
  if (!h.canDiscard(c)) { toast('You can’t throw back the card you just picked up.'); return; }
  if (S.selected === c) {
    // Don't let a double tap throw away a winning hand: ask with the buttons instead.
    if (h.canKnockWith(c)) { toast(h.deadwoodAfterDiscard(c) === 0 ? 'Tap “Go gin!” to finish the hand, or throw it away to keep playing.' : 'Tap “Knock now?” to end the hand, or throw it away to keep playing.'); return; }
    doDiscard(false);
    return;
  }
  S.selected = c;
  sfx('select');
  draw();
}

function doDiscard(knock) {
  const h = S.match.hand;
  const c = S.selected;
  if (!myTurn() || c == null || !h.canDiscard(c)) return;
  if (knock && !h.canKnockWith(c)) return;
  h.discard(c, knock);
  S.selected = null;
  S.suggestion = null;
  persist();
  if (h.phase === 'over') {
    S.message = knock ? (h.result.type === 'gin' ? 'Gin!' : 'You knocked!') : 'The stock ran out.';
    sfx(knock ? 'knock' : 'discard');
    draw({ landed: true });
    handEndSound();
    return;
  }
  sfx('discard');
  S.message = `You discarded the ${label(c)}.`;
  draw({ landed: true });
  scheduleBot();
}

function onHint() {
  const h = S.match.hand;
  if (!myTurn() || S.game.mode === 'daily') return;
  const tip = h.hint();
  if (!tip) return;
  const key = `${h.index}:${h.turns}:${h.phase}`;
  if (S.hintedAt !== key) { S.hints++; S.hintedAt = key; persist(); }
  S.suggestion = tip;
  if (tip.type === 'draw') {
    S.message = tip.source === 'discard'
      ? `Coach: take the ${label(h.discardTop)} from the discard pile.`
      : 'Coach: draw from the stock.';
  } else {
    S.selected = tip.card;
    S.message = `Coach: discard the ${label(tip.card)}${tip.knock ? (h.deadwoodAfterDiscard(tip.card) === 0 ? ' and go gin!' : ' and knock.') : '.'}`;
  }
  draw();
}

async function nextHand() {
  const { match } = S;
  if (match.hand.phase !== 'over' || S.finishing) return;
  if (match.handIndex + 1 >= match.numHands) return finish();
  match.recordHand();
  persist();
  S.message = openingMessage();
  S.selected = null;
  draw();
  if (match.hand.turn === 'bot') scheduleBot();
}

async function finish() {
  S.finishing = true;
  draw();
  const { match, game } = S;
  match.recordHand();
  try {
    const res = await finishGame(game, match.moveLog, S.hints);
    if (S) S.finishing = false;
    go('#/done/' + res.game.id);
  } catch (err) {
    // Put the last hand back so the player can retry.
    S.match = restoreMatch(game.seed, game.hands, match.moveLog, game.level);
    S.finishing = false;
    draw();
    toast(err.message, 'bad');
  }
}

function keys(e) {
  if (!S || e.metaKey || e.ctrlKey || e.altKey || /input|textarea|select/i.test(e.target.tagName)) return;
  const h = S.match.hand;
  const k = e.key.toLowerCase();
  if (h.phase === 'over') {
    if (k === 'enter' || k === 'n' || k === ' ') { e.preventDefault(); nextHand(); }
    return;
  }
  if (k === 's') onDraw('stock');
  else if (k === 'd') onDraw('discard');
  else if (k === 'h') onHint();
  else if (k === 'k' && S.selected != null) doDiscard(true);
  else if ((k === 'enter' || k === ' ') && S.selected != null && h.phase === 'discard') { e.preventDefault(); doDiscard(false); }
  else if ((k === 'arrowleft' || k === 'arrowright') && h.phase === 'discard' && myTurn()) {
    e.preventDefault();
    const order = $$('.hand.mine .card').map(el => Number(el.dataset.card)).filter(c => h.canDiscard(c));
    const i = order.indexOf(S.selected);
    const next = i < 0 ? (k === 'arrowright' ? 0 : order.length - 1) : (i + (k === 'arrowright' ? 1 : -1) + order.length) % order.length;
    S.selected = order[next];
    sfx('select');
    draw();
  }
}

// ---------------------------------------------------------------- drawing
function modeTitle(g) {
  if (g.mode === 'daily') return 'Daily deal';
  if (g.mode === 'link') return 'Challenge';
  return 'Custom duel';
}

function meter(dw) {
  const max = 60;
  const pct = Math.min(100, (dw / max) * 100);
  return `<div class="meter ${dw <= KNOCK_LIMIT ? 'can-knock' : ''}" role="img" aria-label="Deadwood ${dw}">
    <span class="meter-fill" style="width:${pct}%"></span>
    <span class="meter-line" style="left:${(KNOCK_LIMIT / max) * 100}%" title="Knock line"></span>
  </div>`;
}

function draw(fx = {}) {
  if (!S) return;
  const { match, selected, message, botBusy, target, sort, p, game, suggestion } = S;
  const h = match.hand;
  const yours = myTurn();
  const canDraw = yours && h.phase === 'draw';
  const canPick = yours && h.phase === 'discard';
  const hand = h.hands.player;
  const a = analyze(hand);
  const after = selected != null && h.phase === 'discard' ? h.deadwoodAfterDiscard(selected) : null;
  const canKnock = selected != null && canPick && h.canKnockWith(selected);
  const running = match.total;
  const pile = h.discardPile;
  const sugDraw = suggestion && suggestion.type === 'draw' ? suggestion.source : null;
  const lastBot = botMoves(h);
  const botThrewTop = pile.length && lastBot?.threw === pile.at(-1) && h.turn === 'player' && h.phase === 'draw';
  const hintsAllowed = game.mode !== 'daily';
  // Can any discard end the hand? Then say so in plain words.
  let knockable = null;
  if (canPick && selected == null) {
    const outs = hand.filter(c => h.canDiscard(c) && h.canKnockWith(c));
    if (outs.length) knockable = outs.some(c => h.deadwoodAfterDiscard(c) === 0) ? 'gin' : 'knock';
  }
  const coarse = matchMedia('(pointer: coarse)').matches;

  const view = mount(`
  <section class="game ${p.hue}">
    <header class="game-bar">
      <a class="back" href="#/" title="Back to the lobby (your game is saved)">← Lobby</a>
      <div class="chips">
        <span class="chip">${esc(modeTitle(game))} · Hand ${Math.min(match.handIndex + 1, match.numHands)}/${match.numHands}</span>
        <span class="chip ${tone(running)}">You ${signed(running)}</span>
        ${target ? `<span class="chip target" title="Best score on this deck so far">${esc(target.name)} ${signed(target.total)}</span>` : ''}
      </div>
    </header>

    <div class="seat bot-seat">
      ${avatarHtml(game.level, 'md')}
      <div class="seat-info"><b>${esc(p.name)}</b><small>${esc(p.difficulty)} · ${plural(h.hands.bot.length, 'card')}</small></div>
      ${botMoveHtml(h, botBusy)}
      <div class="fan ${fx.botDrew ? 'took' : ''}" style="--n:${h.hands.bot.length}">${h.hands.bot.map(() => backHtml('mini')).join('')}</div>
    </div>

    <div class="felt">
      <button type="button" class="pile stock ${canDraw ? 'live' : ''} ${sugDraw === 'stock' ? 'suggest' : ''}" id="stock" ${canDraw ? '' : 'disabled'}
        aria-label="Draw from the stock, ${h.stock.length} cards left">
        <span class="stack-depth">${backHtml()}${backHtml('d2')}${backHtml('d3')}</span>
        <span class="pile-label">Stock · ${h.stock.length}</span>
      </button>
      <div class="pile discard ${canDraw && pile.length ? 'live' : ''} ${sugDraw === 'discard' ? 'suggest' : ''}">
        <span class="under">${pile.slice(-3, -1).map((c, i) => cardHtml(c, { cls: `old o${i}`, tag: 'span', attrs: 'aria-hidden="true"' })).join('')}</span>
        ${pile.length
          ? cardHtml(pile.at(-1), { cls: `top ${fx.landed ? 'landed' : ''} ${botThrewTop ? 'from-bot' : ''}`, attrs: `id="discardTop" ${canDraw ? '' : 'disabled'} aria-label="Take the ${label(pile.at(-1))} from the discard pile"` })
          : '<div class="card empty"></div>'}
        <span class="pile-label ${botThrewTop ? 'from-bot' : ''}">${botThrewTop ? `<span class="long">${esc(p.name)} threw</span><span class="short">Just thrown</span>` : `Discard · ${pile.length}`}</span>
      </div>
    </div>

    <p class="status ${yours ? 'yours' : ''}" aria-live="polite">${esc(message)}</p>

    <div class="seat you-seat">
      <div class="hand-head">
        <div class="who">${userBadge(S.name, 'sm')} <b>${esc(S.name)}</b></div>
        <div class="dw"><span>Deadwood <b>${hand.length === 11 && after != null ? after : a.deadwood}</b>${hand.length === 11 && after == null ? ' <small>(11 cards)</small>' : ''}</span>
          ${meter(hand.length === 11 && after != null ? after : a.deadwood)}</div>
        <div class="tools">
          ${hintsAllowed ? `<button type="button" class="btn tiny" id="hintBtn" ${yours ? '' : 'disabled'} title="Ask the coach (H)">Coach${S.hints ? ` · ${S.hints}` : ''}</button>` : ''}
          <button type="button" class="btn tiny" id="sortBtn" title="Sort loose cards">Sort: ${sort}</button>
        </div>
      </div>
      <div class="hand mine ${canPick ? 'pickable' : ''}">
        ${groupsHtml(a, {
          sort,
          cardCls: c => [c === selected ? 'selected' : '', c === h.lastDrawn && h.turn === 'player' ? 'new' : '',
            canPick && !h.canDiscard(c) ? 'locked' : ''].join(' '),
        })}
      </div>
      <div class="actions">
        ${canPick && selected != null ? `
          <button type="button" class="btn" id="discardBtn">Throw away the ${label(selected)}</button>
          ${canKnock ? `<button type="button" class="btn primary glow knock" id="knockBtn">${after === 0 ? 'Go gin!' : 'Knock now?'}<small>${after === 0 ? 'no deadwood: 25-point bonus' : `you’d have ${after} deadwood`}</small></button>` : ''}`
          : canPick && knockable ? `<span class="nudge">${knockable === 'gin' ? 'You can go gin! Tap the card to throw away.' : 'You can knock! Tap the card to throw away.'}</span>`
          : canPick ? '<span class="hint">Tap the card you want to throw away.</span>'
          : canDraw ? `<span class="hint">Tap the deck or the face-up card.${coarse ? '' : ' <kbd>S</kbd> / <kbd>D</kbd>'}</span>`
          : h.phase !== 'over' && (botBusy || h.turn === 'bot') ? `<span class="hint waiting">Waiting for ${esc(p.name)}…</span>` : ''}
      </div>
    </div>
  </section>
  ${h.phase === 'over' && !S.holdModal ? handOverHtml(h) : ''}`, { bare: true, keepScroll: !fx.first });

  $('#stock', view)?.addEventListener('click', () => onDraw('stock'));
  $('#discardTop', view)?.addEventListener('click', () => onDraw('discard'));
  $('#sortBtn', view).addEventListener('click', () => {
    S.sort = S.sort === 'suit' ? 'rank' : 'suit';
    settings.set('sort', S.sort);
    draw();
  });
  $('#hintBtn', view)?.addEventListener('click', onHint);
  $$('.hand.mine .card', view).forEach(el => el.addEventListener('click', () => onCard(Number(el.dataset.card))));
  $('#discardBtn', view)?.addEventListener('click', () => doDiscard(false));
  $('#knockBtn', view)?.addEventListener('click', () => doDiscard(true));
  $('#nextBtn')?.addEventListener('click', nextHand);
  $('#nextBtn')?.focus({ preventScroll: true });
  fitTable();
}

// Phones held upright: fit the table, the hand and the buttons on one screen. The hand sits at
// the bottom, near your thumb, and shrinks a step at a time if it needs an extra row.
// Measured rather than done in CSS so it also works with larger text (which zooms the page).
const phoneUpright = matchMedia('(max-width: 620px) and (orientation: portrait)');
const phoneSideways = matchMedia('(orientation: landscape) and (max-height: 540px)');
function fitTable() {
  const game = document.querySelector('.game');
  const hand = game?.querySelector('.hand.mine');
  const seat = game?.querySelector('.you-seat');
  if (!hand || !seat) return;
  game.style.minHeight = '';
  game.style.removeProperty('--pile');
  hand.style.removeProperty('--fit');
  hand.style.removeProperty('--overlap');
  game.classList.remove('tight');
  const upright = phoneUpright.matches;
  if (!upright && !phoneSideways.matches) return;
  const bottom = () => upright ? seat.getBoundingClientRect().bottom + window.scrollY : document.documentElement.scrollHeight;
  const groups = [...hand.querySelectorAll('.group')];
  const narrow = () => { const w = hand.getBoundingClientRect().width; return groups.every(g => g.getBoundingClientRect().width <= w + 1); };
  const fits = () => bottom() <= window.innerHeight + 1 && narrow();
  const scale = game.getBoundingClientRect().height / (game.offsetHeight || 1) || 1;
  // A long run of loose cards wider than the phone: overlap them more before shrinking anything.
  for (const overlap of [-0.5, -0.56, -0.62]) {
    if (narrow()) break;
    hand.style.setProperty('--overlap', overlap);
  }
  const shrink = () => {
    for (const fit of [0.93, 0.86, 0.8, 0.74, 0.68]) {
      if (fits()) break;
      hand.style.setProperty('--fit', fit);
    }
  };
  shrink();
  if (!upright) return;
  if (!fits()) { hand.style.removeProperty('--fit'); game.classList.add('tight'); shrink(); }
  // Room to spare? Bigger deck and discard pile, as big as still fits.
  if (fits()) {
    for (const pile of [76, 68, 60]) {
      game.style.setProperty('--pile', `${pile}px`);
      if (fits()) break;
      game.style.removeProperty('--pile');
    }
  }
  const gap = window.innerHeight - bottom();
  if (gap > 0) game.style.minHeight = `${game.offsetHeight + gap / scale}px`;
}
let fitQueued = 0;
window.addEventListener('resize', () => { cancelAnimationFrame(fitQueued); fitQueued = requestAnimationFrame(fitTable); });

function stampHtml(r) {
  if (r.type === 'dead') return '';
  const word = { gin: 'GIN', undercut: 'UNDERCUT', knock: 'KNOCK' }[r.type];
  const lost = r.winner !== 'player';
  return `<div class="burst ${r.type} ${lost ? 'lost' : ''}" aria-hidden="true">${word}</div>`;
}

function handOverHtml(h) {
  const r = h.result;
  const { match, p } = S;
  const last = match.handIndex + 1 >= match.numHands;
  const side = (who, title, avatar) => {
    const info = r[who];
    return `<div class="reveal">
      <div class="reveal-head">${avatar}<b>${esc(title)}</b><span>Deadwood ${info.deadwood}${info.laid?.length ? ` · laid off ${info.laid.length}` : ''}</span></div>
      <div class="hand small">${groupsHtml(
        { melds: info.melds, deadwoodCards: [...info.deadwoodCards, ...(info.laid || [])] },
        { laid: info.laid || [], tag: 'span' })}</div>
    </div>`;
  };
  const t = tone(r.playerScore);
  const knockerIsYou = r.knocker === 'player';
  const defender = knockerIsYou ? 'bot' : 'player';
  const runningAfter = match.total + r.playerScore;
  return `<div class="overlay"><div class="modal tone-${t} ${r.type}" role="dialog" aria-labelledby="hoTitle">
    <p class="eyebrow">Hand ${h.index + 1} of ${match.numHands}</p>
    ${stampHtml(r)}
    <h2 id="hoTitle">${esc(resultSentence(r, p.name))}</h2>
    <p class="hand-score">This hand <b class="${t}">${signed(r.playerScore)}</b></p>
    ${side('player', S.name, userBadge(S.name, 'xs'))}
    ${side('bot', p.name, avatarHtml(S.game.level, 'xs'))}
    ${r.type === 'knock' || r.type === 'undercut' ? `<p class="math">${knockerIsYou ? 'Your' : `${esc(p.name)}’s`} deadwood ${r[r.knocker].deadwood} vs ${knockerIsYou ? `${esc(p.name)}’s` : 'your'} ${r[defender].deadwood} after lay-offs${r.type === 'undercut' ? ': undercut bonus 25' : ''}.${r[defender].laid.length ? ' <span class="laid-key">Outlined</span> cards were laid off.' : ''}</p>` : ''}
    ${r.type === 'gin' ? '<p class="math">Gin bonus 25 + the other side’s deadwood.</p>' : ''}
    <p class="running">Running total <b class="${tone(runningAfter)}">${signed(runningAfter)}</b></p>
    <div class="modal-foot"><button type="button" class="btn primary big" id="nextBtn" ${S.finishing ? 'disabled' : ''}>${S.finishing ? 'Checking the score…' : last ? 'See the final score' : 'Deal the next hand'}</button></div>
  </div></div>`;
}
