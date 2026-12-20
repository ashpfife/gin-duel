// Shared bits of markup and small UI helpers.
import { isRed, rank, suit, RANKS, SUITS, SUIT_NAMES, bySuitThenRank, byRankThenSuit } from './cards.js';
import { persona } from './personas.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
export const signed = n => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');
export const plural = (n, w, ws = w + 's') => `${n} ${n === 1 ? w : ws}`;
export const tone = n => (n > 0 ? 'pos' : n < 0 ? 'neg' : 'even');
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function toast(msg, kind = '') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = `show ${kind}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.className = ''; }, 2600);
}

export function fmtDay(day, opts = { weekday: 'short', month: 'short', day: 'numeric' }) {
  return new Date(day + 'T12:00:00').toLocaleDateString(undefined, opts);
}

export function fmtDate(ms) {
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// ---------------------------------------------------------------- cards
const FACE = { 10: 'J', 11: 'Q', 12: 'K' };

export function cardFace(c) {
  const r = RANKS[rank(c)], s = SUITS[suit(c)];
  const center = FACE[rank(c)]
    ? `<span class="face"><b>${FACE[rank(c)]}</b><i>${s}</i></span>`
    : `<span class="pip">${s}</span>`;
  return `<span class="corner"><b>${r}</b><i>${s}</i></span>${center}<span class="corner br"><b>${r}</b><i>${s}</i></span>`;
}

export const cardLabel = c => `${RANKS[rank(c)]} of ${SUIT_NAMES[suit(c)]}`;

export function cardHtml(c, { cls = '', attrs = '', tag = 'button' } = {}) {
  const type = tag === 'button' ? 'type="button"' : '';
  return `<${tag} ${type} class="card ${isRed(c) ? 'red' : 'black'} ${cls}" data-card="${c}" ${attrs}
    aria-label="${cardLabel(c)}">${cardFace(c)}</${tag}>`;
}

export const backHtml = (cls = '') => `<div class="card back ${cls}" aria-hidden="true"><span class="back-art"></span></div>`;

// Melds first (each as a group), then deadwood.
export function groupsHtml(analysis, { sort = 'suit', laid = [], cardCls = () => '', cardAttrs = () => '', tag = 'button' } = {}) {
  const sorter = sort === 'rank' ? byRankThenSuit : bySuitThenRank;
  const melds = analysis.melds.map(m => m.slice().sort(bySuitThenRank).sort((a, b) => rank(a) - rank(b)));
  const dead = analysis.deadwoodCards.slice().sort(sorter);
  const render = c => cardHtml(c, { cls: `${cardCls(c)} ${laid.includes(c) ? 'laid' : ''}`, attrs: cardAttrs(c), tag });
  return [
    ...melds.map(m => `<div class="group meld">${m.map(render).join('')}</div>`),
    dead.length ? `<div class="group deadwood">${dead.map(render).join('')}</div>` : '',
  ].join('');
}

// ---------------------------------------------------------------- people
export function avatarHtml(level, size = '') {
  const p = persona(level);
  return `<span class="medallion ${p.hue} ${size}" aria-hidden="true"><span>${esc(p.name.replace(/^The /, '')[0])}</span></span>`;
}

export function userBadge(name, size = '') {
  return `<span class="medallion you ${size}" aria-hidden="true"><span>${esc((name || '?')[0].toUpperCase())}</span></span>`;
}

// ---------------------------------------------------------------- results
// One-line description of a hand's result. With `playerName`, it's told in
// the third person (for replays of someone else's game).
export function resultSentence(r, botName = 'The bot', playerName = null) {
  const pts = plural(r.points, 'point');
  const P = playerName;
  switch (r.type) {
    case 'dead': return 'The stock ran dry. Nobody scores this hand.';
    case 'gin': return r.winner === 'player'
      ? (P ? `${P} went gin for ${pts}.` : `Gin! You take ${pts}.`)
      : `${botName} went gin for ${pts}.`;
    case 'undercut': return r.winner === 'player'
      ? `${P || 'You'} undercut ${botName}’s knock: ${pts}.`
      : `${botName} undercut ${P ? P + '’s' : 'your'} knock: ${pts}.`;
    default: return r.winner === 'player'
      ? `${P || 'You'} knocked and won ${pts}.`
      : `${botName} knocked and won ${pts}.`;
  }
}

const TYPE_LABEL = { gin: 'gin', undercut: 'undercut', knock: 'knock', dead: 'dead' };

// Compact per-hand chips from a summary [{t, w, p, s}].
export function handChips(summary) {
  return (summary || []).map(h => `<span class="hchip ${tone(h.s)}" title="${TYPE_LABEL[h.t]}${h.w ? (h.w === 'p' ? ' (you)' : ' (bot)') : ''}">
    <b>${signed(h.s)}</b><small>${TYPE_LABEL[h.t]}</small></span>`).join('');
}

export function summaryOf(results) {
  return results.map(r => ({ t: r.type, w: r.winner === 'player' ? 'p' : r.winner === 'bot' ? 'b' : null, p: r.points, s: r.playerScore }));
}

// Emoji grid for sharing a result as text.
export function emojiLine(summary) {
  return (summary || []).map(h => (h.t === 'gin' && h.w === 'p' ? '🟨' : h.s > 0 ? '🟩' : h.s < 0 ? '🟥' : '⬛')).join('');
}

export async function copyText(text, okMsg = 'Copied.') {
  try { await navigator.clipboard.writeText(text); toast(okMsg); return true; }
  catch { toast('Couldn’t copy automatically. Select the text and copy it.'); return false; }
}

export function shareOrCopy({ title, text, url }, okMsg = 'Copied, ready to paste.') {
  if (navigator.share) {
    navigator.share({ title, text, url }).catch(() => {});
    return;
  }
  copyText(url ? `${text}\n${url}` : text, okMsg);
}

export function rulesHtml() {
  return `<ul class="rules-list">
    <li><b>Each turn</b>, draw from the stock or take the top discard, then discard one card. You can’t throw back the card you just picked up.</li>
    <li><b>Melds</b> are sets (3–4 of a rank) or runs (3+ in a suit, ace low). Your hand is arranged into its best melds automatically. Everything else is <b>deadwood</b>: face cards count 10, aces 1.</li>
    <li><b>Knock</b> when your deadwood is 10 or less after discarding. The other side lays off what it can onto your melds, and you win the difference in deadwood.</li>
    <li><b>Gin</b> (no deadwood) scores 25 plus the opponent’s deadwood, with no lay-offs.</li>
    <li><b>Undercut</b>: if the defender’s deadwood is less than or equal to the knocker’s, the defender scores 25 plus the difference.</li>
    <li>If the stock gets down to 2 cards, the hand is dead and nobody scores.</li>
    <li><b>Your score</b> is the points you win minus the points the bot wins, over every hand of the game.</li>
  </ul>`;
}

// A shower of card suits for the big moments (gin, a win). Lighter when the
// player prefers less motion.
export function celebrate(strength = 1) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  box.setAttribute('aria-hidden', 'true');
  const suits = ['♠', '♥', '♦', '♣'];
  const colors = ['#f3dca6', '#d6b26e', '#ff917c', '#fbf6ea', '#7ad9a6'];
  const n = Math.round(34 * strength);
  for (let i = 0; i < n; i++) {
    const el = document.createElement('i');
    el.textContent = suits[i % 4];
    el.style.left = `${Math.random() * 100}%`;
    el.style.color = colors[i % colors.length];
    el.style.fontSize = `${18 + Math.random() * 26}px`;
    el.style.setProperty('--x', `${(Math.random() - .5) * 220}px`);
    el.style.setProperty('--r', `${(Math.random() - .5) * 900}deg`);
    el.style.setProperty('--d', `${Math.random() * .7}s`);
    el.style.setProperty('--t', `${2.2 + Math.random() * 1.6}s`);
    box.appendChild(el);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4800);
  try { navigator.vibrate?.(strength > 1 ? [40, 60, 40, 60, 120] : [40, 50, 60]); } catch { /* not supported */ }
}

// Larger text and cards, remembered on this device.
export function applyTextSize(big) {
  document.documentElement.classList.toggle('big', !!big);
}
