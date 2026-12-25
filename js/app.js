import { label, isRed, rank, suit, RANKS, SUITS, bySuitThenRank, byRankThenSuit } from './cards.js';
import { analyze } from './melds.js';
import { restoreMatch, RULES, LEVELS, DEFAULT_RULES, BIG_GIN_BONUS } from './engine.js';
import { randomSeed } from './rng.js';
import { decodeChallenge, verifyPlayers, mergePlayers, samePlayer, challengeUrl, NewerLinkError } from './share.js';
import { dailySeed, dailyDay, dailyRules, dayName } from './daily.js';
import { reviewHand, firstSplit, describe } from './review.js';
import { matchLuck } from './luck.js';

const app = document.getElementById('app');
const BOT_DRAW_DELAY = 650;
const BOT_DISCARD_DELAY = 800;

// ---------- storage (all wrapped: storage can be unavailable) ----------
const store = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem('ginDuel.' + key); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('ginDuel.' + key, JSON.stringify(value)); } catch { /* ignore */ }
  },
  remove(key) {
    try { localStorage.removeItem('ginDuel.' + key); } catch { /* ignore */ }
  },
};
// Rules-1 keys have no suffix, so games saved before rules were versioned still load.
const gameKey = (seed, n, rules) => `${seed}|${n}${rules === 1 ? '' : `|r${rules}`}`;

// ---------- helpers ----------
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const tone = n => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
const signed = n => (n > 0 ? `+${n}` : `${n}`);
const LEVEL_NAMES = { beginner: 'Beginner', regular: 'Regular', expert: 'Expert' };
const botName = rules => (RULES[rules].level ? `${LEVEL_NAMES[RULES[rules].level]} bot` : 'Bot');
const botTag = rules => (RULES[rules].level ? ` · ${botName(rules)}` : '');
const LEVEL_NOTES = {
  beginner: 'Collects pairs, grabs hopeful discards and doesn’t watch what you take.',
  regular: 'Counts cards and watches what you take, but knocks as soon as it can.',
  expert: 'Plays the odds, guards its discards and waits for gin when it’s close.',
};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2200);
}

function cardHtml(c, { cls = '', attrs = '' } = {}) {
  return `<button type="button" class="card ${isRed(c) ? 'red' : 'black'} ${cls}" data-card="${c}" ${attrs}
    aria-label="${RANKS[rank(c)]} of ${['spades', 'hearts', 'diamonds', 'clubs'][suit(c)]}">
    <span class="corner"><b>${RANKS[rank(c)]}</b><i>${SUITS[suit(c)]}</i></span>
    <span class="pip">${SUITS[suit(c)]}</span>
    <span class="corner br"><b>${RANKS[rank(c)]}</b><i>${SUITS[suit(c)]}</i></span>
  </button>`;
}
const backHtml = (cls = '') => `<div class="card back ${cls}" aria-hidden="true"></div>`;

function groupsHtml(analysis, { sort = 'suit', laid = [], cardCls = () => '', cardAttrs = () => '' } = {}) {
  const sorter = sort === 'rank' ? byRankThenSuit : bySuitThenRank;
  const melds = analysis.melds.map(m => m.slice().sort(bySuitThenRank).sort((a, b) => rank(a) - rank(b)));
  const dead = analysis.deadwoodCards.slice().sort(sorter);
  const render = c => cardHtml(c, { cls: `${cardCls(c)} ${laid.includes(c) ? 'laid' : ''}`, attrs: cardAttrs(c) });
  return [
    ...melds.map(m => `<div class="group meld">${m.map(render).join('')}</div>`),
    dead.length ? `<div class="group deadwood">${dead.map(render).join('')}</div>` : '',
  ].join('');
}

function resultSentence(r) {
  const pts = plural(r.points, 'point');
  switch (r.type) {
    case 'dead': return 'The stock ran out — nobody scores this hand.';
    case 'gin': return r.winner === 'player' ? `You went gin — ${pts}!` : `The bot went gin — ${pts}.`;
    case 'bigGin': return r.winner === 'player' ? `Big gin! You melded all 11 cards — ${pts}!` : `The bot went big gin — ${pts}.`;
    case 'undercut': return r.winner === 'player'
      ? `You undercut the bot’s knock — ${pts}!`
      : `The bot undercut your knock — ${pts}.`;
    default: return r.winner === 'player' ? `You knocked and won ${pts}.` : `The bot knocked and won ${pts}.`;
  }
}
const typeTag = r => (r.type === 'bigGin' ? 'big gin' : r.type);

// ---------- state ----------
let state = { screen: 'home' };
let botTimer = null;
const clearBot = () => { clearTimeout(botTimer); botTimer = null; };
let solver = null;
const stopSolver = () => { solver?.terminate(); solver = null; };

function setHash(code) {
  history.replaceState(null, '', code ? `#c=${code}` : location.pathname + location.search);
}

function linkData() {
  const m = location.hash.match(/^#c=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try { return decodeChallenge(m[1]); } catch (e) { return e instanceof NewerLinkError ? 'newer' : 'invalid'; }
}

// ---------- routing ----------
function route() {
  clearBot();
  stopSolver();
  const data = linkData();
  if (!data) return showHome();
  if (data === 'invalid') { toast('That challenge link looks broken.'); setHash(null); return showHome(); }
  if (data === 'newer') { toast('That link needs a newer version. Refresh the page and try again.'); setHash(null); return showHome(); }
  const key = gameKey(data.seed, data.numHands, data.rules);
  const played = store.get('played.' + key);
  if (played) {
    // Remember everyone we've seen on this deck so far.
    let known = played.others || [];
    for (const p of data.players) if (!samePlayer(p, played)) known = mergePlayers(known, p);
    store.set('played.' + key, { ...played, others: known });
    return showResults(data.seed, data.numHands, data.rules);
  }
  const progress = store.get('progress.' + key);
  if (progress) return startGame(data.seed, data.numHands, data.rules, progress.name, data.players, progress.log);
  return showIntro(data);
}

// ---------- home ----------
function showHome() {
  state = { screen: 'home' };
  const name = store.get('name', '');
  const recent = store.get('recent', []).slice(0, 5);
  const savedLevel = store.get('level');
  const level = Object.hasOwn(LEVELS, savedLevel ?? '') ? savedLevel : 'regular';
  const today = dayName(new Date());
  app.innerHTML = `
  <section class="panel home">
    <div class="brand">
      <div class="logo-cards">${cardHtml(0, { cls: 'tilt-l' })}${cardHtml(13 + 12, { cls: 'tilt-r' })}</div>
      <h1>Gin Duel</h1>
      <p class="tagline">Play gin rummy against the bot. Then send a friend the <em>exact same deck</em> and see who plays it better.</p>
    </div>
    <form id="startForm" class="stack">
      <label class="field"><span>Your name</span>
        <input id="name" maxlength="24" autocomplete="nickname" placeholder="e.g. Ash" value="${esc(name)}" required></label>
      <fieldset class="field"><legend>Length</legend>
        <div class="seg">
          ${[1, 3, 5].map(n => `<label><input type="radio" name="hands" value="${n}" ${n === 3 ? 'checked' : ''}><span>${plural(n, 'hand')}</span></label>`).join('')}
        </div>
      </fieldset>
      <fieldset class="field"><legend>Bot</legend>
        <div class="seg">
          ${Object.keys(LEVELS).map(l => `<label><input type="radio" name="level" value="${l}" ${l === level ? 'checked' : ''}><span>${LEVEL_NAMES[l]}</span></label>`).join('')}
        </div>
        <p class="field-note" id="levelNote" role="status">${LEVEL_NOTES[level]}</p>
      </fieldset>
      <button class="btn primary big" type="submit">Deal a new duel</button>
      <button class="btn ghost" type="button" id="daily">Play today’s daily deck (3 hands${RULES[dailyRules(today)].level ? `, ${botName(dailyRules(today))}` : ''})</button>
    </form>
    ${recent.length ? `<div class="recent"><h3>Your recent duels</h3>${recent.map(r => `
      <a class="recent-row" href="#c=${r.code}"><span>${esc(r.title)}</span><b class="${r.total >= 0 ? 'pos' : 'neg'}">${signed(r.total)}</b></a>`).join('')}</div>` : ''}
    <details class="rules">
      <summary>How it works</summary>
      ${rulesHtml()}
    </details>
  </section>`;
  const begin = (seed, n, rules) => {
    const nm = document.getElementById('name').value.trim();
    if (!nm) { document.getElementById('name').focus(); return toast('Enter your name first.'); }
    store.set('name', nm);
    const key = gameKey(seed, n, rules);
    const code = challengeUrl({ seed, numHands: n, rules, players: [] }).split('#c=')[1];
    if (!store.get('played.' + key)) store.set('progress.' + key, { name: nm, log: '' });
    setHash(code);
    route();
  };
  document.getElementById('startForm').addEventListener('submit', e => {
    e.preventDefault();
    const form = new FormData(e.target);
    store.set('level', form.get('level'));
    begin(randomSeed(), Number(form.get('hands')), LEVELS[form.get('level')]);
  });
  app.querySelectorAll('[name=level]').forEach(el => el.addEventListener('change', () => {
    document.getElementById('levelNote').textContent = LEVEL_NOTES[el.value];
  }));
  document.getElementById('daily').addEventListener('click', () => begin(dailySeed(today), 3, dailyRules(today)));
}

function rulesHtml(rules = DEFAULT_RULES) {
  return `<ul>
    <li><b>The duel:</b> you and your friend each play the bot on an identical deck — same deals, same stock cards. Your next stock card is the same whatever your friend did, and the bot has no randomness, so any difference in the result comes from your decisions.</li>
    <li><b>Your score</b> is points you win minus points the bot wins across all hands. Higher beats your friend.</li>
    <li><b>Each turn:</b> draw from the stock or take the top discard, then discard one card. You can’t throw back the card you just picked up.</li>
    <li><b>Melds</b> are sets (3–4 of a rank) or runs (3+ in a suit, ace low). Your hand is arranged into the best melds automatically. Everything else is <b>deadwood</b> (face cards 10, ace 1).</li>
    <li><b>Knock</b> when your deadwood is 10 or less after discarding. The defender lays off cards onto your melds, then you win the difference in deadwood.</li>
    <li><b>Gin</b> (0 deadwood) scores 25 + the opponent’s deadwood, no lay-offs. An <b>undercut</b> (defender’s deadwood ≤ knocker’s) gives the defender 25 + the difference.</li>
    ${RULES[rules].bigGin ? `<li><b>Big gin:</b> if your draw leaves all 11 cards melded, you can end the hand without discarding. It scores ${BIG_GIN_BONUS} + the opponent’s deadwood, no lay-offs.</li>` : ''}
    <li>If the stock gets down to 2 cards, the hand is dead and nobody scores.</li>
  </ul>`;
}

// ---------- challenge intro ----------
function showIntro(data) {
  state = { screen: 'intro' };
  const players = verifyPlayers(data.seed, data.numHands, data.rules, data.players).filter(p => p.valid)
    .sort((a, b) => b.total - a.total);
  const name = store.get('name', '');
  const lead = players[0];
  app.innerHTML = `
  <section class="panel intro">
    <p class="eyebrow">Gin Duel · ${plural(data.numHands, 'hand')}${botTag(data.rules)}</p>
    ${lead
      ? `<h1>${esc(lead.name)} challenged you</h1>
         <p class="tagline">${players.length === 1 ? `${esc(lead.name)} played this exact deck against the bot and finished` : 'Scores to beat on this exact deck:'}
         ${players.length === 1 ? `<b class="${lead.total >= 0 ? 'pos' : 'neg'}">${signed(lead.total)}</b>. Play the same cards and beat that.` : ''}</p>
         ${players.length > 1 ? `<ol class="board">${players.map(p => `<li><span>${esc(p.name)}</span><b class="${p.total >= 0 ? 'pos' : 'neg'}">${signed(p.total)}</b></li>`).join('')}</ol>` : ''}`
      : `<h1>A fresh deck</h1><p class="tagline">Nobody has played this deck yet. Set the score to beat.</p>`}
    <form id="introForm" class="stack">
      <label class="field"><span>Your name</span>
        <input id="name" maxlength="24" autocomplete="nickname" value="${esc(name)}" required></label>
      <button class="btn primary big" type="submit">Play this deck</button>
      <a class="btn ghost" href="./">Start my own duel instead</a>
    </form>
    <details class="rules"><summary>How it works</summary>${rulesHtml(data.rules)}</details>
  </section>`;
  document.getElementById('introForm').addEventListener('submit', e => {
    e.preventDefault();
    const nm = document.getElementById('name').value.trim();
    if (!nm) return;
    store.set('name', nm);
    store.set('progress.' + gameKey(data.seed, data.numHands, data.rules), { name: nm, log: '' });
    startGame(data.seed, data.numHands, data.rules, nm, data.players, '');
  });
}

// ---------- game ----------
function startGame(seed, numHands, rules, name, rivals, log) {
  let match;
  try { match = restoreMatch(seed, numHands, log || '', rules); }
  catch { match = restoreMatch(seed, numHands, '', rules); }
  const verifiedRivals = verifyPlayers(seed, numHands, rules, rivals).filter(p => p.valid);
  const best = verifiedRivals.sort((a, b) => b.total - a.total)[0] || null;
  state = {
    screen: 'game', seed, numHands, rules, name, rivals, match, target: best,
    selected: null, sort: store.get('sort', 'suit'), message: '', botBusy: false,
  };
  if (match.hand.phase === 'over') { renderGame(); return; }
  state.message = openingMessage();
  renderGame();
  if (match.hand.turn === 'bot') scheduleBot();
}

function openingMessage() {
  const h = state.match.hand;
  const n = h.index + 1;
  const last = h.events.at(-1);
  if (last) {
    return last.who === 'bot' && last.type === 'discard'
      ? `The bot discarded the ${label(last.card)}. Your turn — draw a card.`
      : h.canBigGin('player') ? 'All 11 cards are melded: that’s big gin!'
      : h.phase === 'discard' ? 'Choose a card to discard.' : 'Your turn — draw a card.';
  }
  return h.starter === 'player'
    ? `Hand ${n}: you go first. Draw from the stock or take the ${label(h.discardTop)}.`
    : `Hand ${n}: the bot goes first.`;
}

function saveProgress() {
  const { seed, numHands, rules, name, match } = state;
  store.set('progress.' + gameKey(seed, numHands, rules), { name, log: match.liveLog });
}

function scheduleBot() {
  const h = state.match.hand;
  state.botBusy = true;
  renderGame();
  botTimer = setTimeout(() => {
    const ev = h.botDraw();
    state.message = h.events.at(-1).source === 'discard'
      ? `The bot took the ${label(ev)}.`
      : 'The bot drew from the stock.';
    renderGame();
    botTimer = setTimeout(() => {
      const { card, knock, bigGin } = h.botDiscard();
      state.botBusy = false;
      if (h.phase === 'over') {
        state.message = bigGin ? 'The bot went big gin.' : knock ? `The bot knocked, discarding the ${label(card)}.` : 'The stock ran out.';
      } else {
        state.message = `The bot discarded the ${label(card)}. Your turn — draw a card.`;
      }
      saveProgress();
      renderGame();
    }, BOT_DISCARD_DELAY);
  }, BOT_DRAW_DELAY);
}

function onDraw(source) {
  const h = state.match.hand;
  if (state.botBusy || h.turn !== 'player' || h.phase !== 'draw') return;
  const c = h.draw(source);
  state.selected = null;
  state.message = h.canBigGin() ? `You ${source === 'discard' ? 'took' : 'drew'} the ${label(c)}. All 11 cards are melded: that’s big gin!`
    : source === 'discard' ? `You took the ${label(c)}. Now discard a card (not the ${label(c)}).`
    : `You drew the ${label(c)}. Now choose a card to discard.`;
  saveProgress();
  renderGame();
}

function onCard(c) {
  const h = state.match.hand;
  if (state.botBusy || h.turn !== 'player' || h.phase !== 'discard') return;
  if (!h.canDiscard(c)) return toast('You can’t throw back the card you just picked up.');
  if (state.selected === c) return doDiscard(false);
  state.selected = c;
  renderGame();
}

function doDiscard(knock) {
  const h = state.match.hand;
  const c = state.selected;
  if (c == null || !h.canDiscard(c)) return;
  if (knock && !h.canKnockWith(c)) return;
  h.discard(c, knock);
  state.selected = null;
  saveProgress();
  if (h.phase === 'over') {
    state.message = knock ? 'You knocked!' : 'The stock ran out.';
    renderGame();
    return;
  }
  state.message = `You discarded the ${label(c)}.`;
  scheduleBot();
}

function doBigGin() {
  const h = state.match.hand;
  if (state.botBusy || !h.canBigGin('player')) return;
  h.bigGin();
  state.selected = null;
  state.message = 'You went big gin!';
  saveProgress();
  renderGame();
}

function nextHand() {
  const { match } = state;
  match.recordHand();
  if (match.over) return finishMatch();
  saveProgress();
  state.message = openingMessage();
  state.selected = null;
  renderGame();
  if (match.hand.turn === 'bot') scheduleBot();
}

function finishMatch() {
  const { seed, numHands, rules, name, rivals, match } = state;
  const key = gameKey(seed, numHands, rules);
  store.set('played.' + key, { name, moves: match.moveLog, others: rivals });
  store.remove('progress.' + key);
  showResults(seed, numHands, rules);
}

function renderGame() {
  const { match, selected, message, botBusy, target, sort } = state;
  const h = match.hand;
  const yourTurn = h.turn === 'player' && !botBusy && h.phase !== 'over';
  const canDraw = yourTurn && h.phase === 'draw';
  const canPick = yourTurn && h.phase === 'discard';
  const hand = h.hands.player;
  const a = analyze(hand);
  const after = selected != null ? h.deadwoodAfterDiscard(selected) : null;
  const canKnock = selected != null && h.canKnockWith(selected);
  const running = match.total;

  app.innerHTML = `
  <section class="game">
    <header class="topbar">
      <a class="home-link" href="./" title="Home">Gin Duel</a>
      <div class="chips">
        <span class="chip">Hand ${Math.min(match.handIndex + 1, match.numHands)} / ${match.numHands}</span>
        <span class="chip ${running >= 0 ? 'pos' : 'neg'}">You ${signed(running)}</span>
        ${target ? `<span class="chip target" title="Best score on this deck">${esc(target.name)} ${signed(target.total)}</span>` : ''}
      </div>
    </header>

    <div class="opponent">
      <div class="who"><span class="avatar">🤖</span> ${botName(state.rules)} <small>${plural(h.hands.bot.length, 'card')}</small></div>
      <div class="fan">${h.hands.bot.map(() => backHtml()).join('')}</div>
    </div>

    <div class="table">
      <button type="button" class="pile stock ${canDraw ? 'live' : ''}" id="stock" ${canDraw ? '' : 'disabled'} aria-label="Draw from stock">
        ${backHtml()}<span class="count">${h.stockLeft}</span><span class="pile-label">Stock</span>
      </button>
      <div class="pile discard ${canDraw && h.discardPile.length ? 'live' : ''}">
        ${h.discardPile.length > 1 ? `<div class="under">${backHtml('ghost')}</div>` : ''}
        ${h.discardPile.length ? cardHtml(h.discardTop, { attrs: `id="discardTop" ${canDraw ? '' : 'disabled'}` }) : '<div class="card empty"></div>'}
        <span class="pile-label">Discard</span>
      </div>
    </div>

    <p class="status ${yourTurn ? 'yours' : ''}">${botBusy ? '<span class="dots"></span> ' : ''}${esc(message)}</p>

    <div class="player">
      <div class="hand-head">
        <div class="who"><span class="avatar">🙂</span> ${esc(state.name)}</div>
        <div class="dw">Deadwood <b>${a.deadwood}</b>${hand.length === 11 ? ' <small>(11 cards)</small>' : ''}</div>
        <button type="button" class="btn tiny" id="sortBtn">Sort: ${sort}</button>
      </div>
      <div class="hand ${canPick ? 'pickable' : ''}">
        ${groupsHtml(a, {
          sort,
          cardCls: c => [c === selected ? 'selected' : '', c === h.lastDrawn && h.turn === 'player' ? 'new' : '',
            canPick && !h.canDiscard(c) ? 'locked' : ''].join(' '),
        })}
      </div>
      <div class="actions">
        ${canPick && h.canBigGin() ? '<button type="button" class="btn primary" id="bigGinBtn">Big gin!</button>' : ''}
        ${canPick && selected != null ? `
          <span class="hint">Deadwood after: <b>${after}</b></span>
          <button type="button" class="btn" id="discardBtn">Discard ${label(selected)}</button>
          ${canKnock ? `<button type="button" class="btn primary" id="knockBtn">${after === 0 ? 'Gin!' : `Knock (${after})`}</button>` : ''}`
          : canPick ? '<span class="hint">Tap a card to select it, tap again to discard.</span>'
          : canDraw ? '<span class="hint">Tap the stock or the discard pile.</span>' : ''}
      </div>
    </div>
  </section>
  ${h.phase === 'over' ? handOverHtml(h) : ''}`;

  document.getElementById('stock')?.addEventListener('click', () => onDraw('stock'));
  document.getElementById('discardTop')?.addEventListener('click', () => onDraw('discard'));
  document.getElementById('sortBtn').addEventListener('click', () => {
    state.sort = state.sort === 'suit' ? 'rank' : 'suit';
    store.set('sort', state.sort);
    renderGame();
  });
  app.querySelectorAll('.hand .card').forEach(el => el.addEventListener('click', () => onCard(Number(el.dataset.card))));
  document.getElementById('discardBtn')?.addEventListener('click', () => doDiscard(false));
  document.getElementById('knockBtn')?.addEventListener('click', () => doDiscard(true));
  document.getElementById('bigGinBtn')?.addEventListener('click', doBigGin);
  document.getElementById('nextBtn')?.addEventListener('click', nextHand);
}

function handOverHtml(h) {
  const r = h.result;
  const last = state.match.handIndex + 1 >= state.match.numHands;
  const side = (who, title) => {
    const info = r[who];
    const dw = info.deadwood;
    return `<div class="reveal">
      <div class="reveal-head"><b>${title}</b><span>Deadwood ${dw}${info.laid?.length ? ` · laid off ${info.laid.length}` : ''}</span></div>
      <div class="hand small">${groupsHtml(
        { melds: info.melds, deadwoodCards: [...info.deadwoodCards, ...(info.laid || [])] },
        { laid: info.laid || [], cardAttrs: () => 'tabindex="-1"' })}</div>
    </div>`;
  };
  const mood = r.playerScore > 0 ? 'win' : r.playerScore < 0 ? 'loss' : 'even';
  return `<div class="overlay"><div class="modal ${mood}" role="dialog" aria-labelledby="hoTitle">
    <p class="eyebrow">Hand ${h.index + 1} of ${state.match.numHands}</p>
    <h2 id="hoTitle">${esc(resultSentence(r))}</h2>
    <p class="hand-score">This hand: <b class="${r.playerScore > 0 ? 'pos' : r.playerScore < 0 ? 'neg' : ''}">${signed(r.playerScore)}</b></p>
    ${side('player', esc(state.name))}
    ${side('bot', 'Bot')}
    ${r.type === 'knock' || r.type === 'undercut' ? `<p class="math">${r.knocker === 'player' ? 'Your' : 'Bot’s'} deadwood ${r[r.knocker].deadwood} vs ${r.knocker === 'player' ? 'bot’s' : 'your'} ${r[r.knocker === 'player' ? 'bot' : 'player'].deadwood} after lay-offs${r.type === 'undercut' ? ' → undercut bonus 25' : ''}.${r[r.knocker === 'player' ? 'bot' : 'player'].laid.length ? ' <span class="laid-key">Blue</span> = laid off.' : ''}</p>` : ''}
    ${r.type === 'gin' ? '<p class="math">Gin bonus 25 + opponent’s deadwood</p>' : ''}
    ${r.type === 'bigGin' ? `<p class="math">Big gin bonus ${BIG_GIN_BONUS} + opponent’s deadwood</p>` : ''}
    <p class="running">Running total: <b class="${state.match.total + r.playerScore >= 0 ? 'pos' : 'neg'}">${signed(state.match.total + r.playerScore)}</b></p>
    <button type="button" class="btn primary big" id="nextBtn">${last ? 'See how you did' : 'Next hand'}</button>
  </div></div>`;
}

// ---------- results ----------
function showResults(seed, numHands, rules) {
  state = { screen: 'results' };
  const key = gameKey(seed, numHands, rules);
  const mine = store.get('played.' + key);
  const others = verifyPlayers(seed, numHands, rules, (mine.others || []).filter(p => !samePlayer(p, mine)));
  const [me] = verifyPlayers(seed, numHands, rules, [{ name: mine.name, moves: mine.moves }]);
  // On a tie you're listed first.
  const verified = [me, ...others].filter(p => p.valid).sort((a, b) => b.total - a.total);
  const rivals = verified.filter(p => p !== me);
  const place = p => 1 + verified.filter(q => q.total > p.total).length;
  const day = dailyDay(seed);
  const url = challengeUrl({ seed, numHands, rules, players: verified.map(p => ({ name: p.name, moves: p.moves })) });
  const code = url.split('#c=')[1];
  if (!me.valid) return showUnverified(key, numHands, verified);
  setHash(code);

  // Remember in recent list
  const recent = store.get('recent', []).filter(r => r.key !== key);
  recent.unshift({ key, code, total: me.total,
    title: day ? `Daily deck ${day}` : `${plural(numHands, 'hand')}${botTag(rules)} · ${rivals.length ? 'vs ' + rivals.map(o => o.name).join(', ') : 'no rivals yet'}` });
  store.set('recent', recent.slice(0, 10));

  let headline, sub;
  if (!rivals.length) {
    headline = `You finished ${signed(me.total)} against the bot`;
    sub = 'Now send this exact deck to someone and see if they can beat you.';
  } else {
    const rival = rivals[0]; // the best of them
    const margin = me.total - rival.total;
    headline = margin === 0 ? `Dead even with ${esc(rival.name)}`
      : margin > 0 ? `You beat ${esc(rival.name)} by ${margin}` : `${esc(rival.name)} beat you by ${-margin}`;
    sub = `Same deck, same bot. You finished ${signed(me.total)}.` + (rivals.length > 1 ? ` You placed #${place(me)} of ${verified.length}.` : '');
  }

  for (const p of verified) p.adjusted = Math.round(p.total - matchLuck(seed, p.moves, rules));
  const handCell = (i, playerIndex, r) => `<td><button type="button" class="hand-cell" data-watch="${playerIndex}" data-hand="${i}"
    aria-label="Watch ${esc(verified[playerIndex].name)}’s hand ${i + 1}"><b class="${tone(r.playerScore)}">${signed(r.playerScore)}</b><small class="tag ${typeTag(r)}">${typeTag(r)}</small></button></td>`;

  app.innerHTML = `
  <section class="panel results">
    <p class="eyebrow">Gin Duel · ${day ? 'Daily deck ' + day : plural(numHands, 'hand')}${botTag(rules)}</p>
    <h1>${headline}</h1>
    <p class="tagline">${sub}</p>
    <div class="table-wrap"><table class="scores">
      <thead><tr><th>Player</th><th>Total</th>${Array.from({ length: numHands }, (_, i) => `<th>H${i + 1}</th>`).join('')}<th>Luck-free</th></tr></thead>
      <tbody id="scoreRows">${verified.map((p, i) => `<tr class="${p === me ? 'me' : ''}">
        <td><span class="place">${place(p)}</span>${esc(p.name)}${p === me ? ' <small>(you)</small>' : ''}</td>
        <td class="total ${p.total >= 0 ? 'pos' : 'neg'}">${signed(p.total)}</td>
        ${p.results.map((r, h) => handCell(h, i, r)).join('')}
        <td class="luck-free">${signed(p.adjusted)}</td></tr>`).join('')}
        <tr class="best" id="bestRow"><td><span class="place">★</span>Best line</td><td class="total">…</td>${'<td>…</td>'.repeat(numHands)}<td></td></tr>
      </tbody></table></div>
    <p class="table-note">Tap a hand to watch it. <b>Luck-free</b> is an estimate of the score without lucky or unlucky draws; the total still decides the duel. <b>Best line</b> is the best a solver that can see every card could find.</p>
    <p class="table-note" id="bestNote" role="status">Looking for the best line…</p>
    ${splitsHtml(seed, rules, me, rivals, verified)}
    <div class="share">
      <h3>${rivals.length ? 'Send the updated standings' : 'Challenge someone'}</h3>
      <p>Anyone who opens this link plays the identical deck. Their score is added to the table, so have them send the link back.</p>
      <div class="share-row"><input id="shareUrl" readonly value="${esc(url)}" aria-label="Challenge link">
        <button class="btn primary" id="copyBtn" type="button">Copy link</button></div>
      ${navigator.share ? '<button class="btn" id="nativeShare" type="button">Share…</button>' : ''}
    </div>
    <div class="row-buttons"><a class="btn ghost" href="./" id="newBtn">Start a new duel</a></div>
    <details class="rules"><summary>How scoring works</summary>${rulesHtml(rules)}</details>
  </section>`;

  const shareText = `I scored ${signed(me.total)} against the ${RULES[rules].level ? botName(rules) : 'bot'} in Gin Duel. Same deck — can you beat me?`;
  document.getElementById('copyBtn').addEventListener('click', async () => {
    const input = document.getElementById('shareUrl');
    try { await navigator.clipboard.writeText(input.value); toast('Link copied — send it to your rival.'); }
    catch { input.select(); toast('Select the link and copy it.'); }
  });
  document.getElementById('nativeShare')?.addEventListener('click', () => {
    navigator.share({ title: 'Gin Duel challenge', text: shareText, url }).catch(() => {});
  });
  document.getElementById('newBtn').addEventListener('click', e => { e.preventDefault(); stopSolver(); setHash(null); showHome(); });
  app.querySelectorAll('[data-watch]').forEach(el => el.addEventListener('click', () => {
    const p = verified[Number(el.dataset.watch)], i = Number(el.dataset.hand);
    watchHand({ name: p === me ? 'You' : p.name, seed, index: i, rules, moves: p.moves.split('_')[i], step: Number(el.dataset.step ?? 0) });
  }));
  findBestLine(seed, numHands, rules, key, verified, me);
}

// Your saved moves don't replay under the rules they were saved with.
function showUnverified(key, numHands, verified) {
  app.innerHTML = `
  <section class="panel results">
    <p class="eyebrow">Gin Duel · ${plural(numHands, 'hand')}</p>
    <h1>This saved game can’t be checked</h1>
    <p class="tagline">Your saved moves don’t match this deck, so there’s no score to show. You can play the deck again.</p>
    ${verified.length ? `<ol class="board">${verified.map(p => `<li><span>${esc(p.name)}</span><b class="${tone(p.total)}">${signed(p.total)}</b></li>`).join('')}</ol>` : ''}
    <div class="row-buttons"><button type="button" class="btn primary" id="againBtn">Play this deck again</button>
      <a class="btn ghost" href="./">Home</a></div>
  </section>`;
  document.getElementById('againBtn').addEventListener('click', () => { store.remove('played.' + key); route(); });
}

// Hand by hand, the first choice you and your top rival made differently
// (skipping rivals who played exactly as you did: there's nothing to compare).
function splitsHtml(seed, rules, me, rivals, verified) {
  const rival = rivals.find(p => p.moves !== me.moves);
  if (!rival) return '';
  const theirs = rival.moves.split('_');
  const rows = me.moves.split('_').map((moves, i) => {
    const split = firstSplit(reviewHand(seed, i, moves, rules), reviewHand(seed, i, theirs[i], rules));
    if (!split) return `<li><b>Hand ${i + 1}</b><span>You played it identically.</span></li>`;
    const watch = (p, text) => `<button type="button" class="link" data-watch="${verified.indexOf(p)}" data-hand="${i}" data-step="${split.step}">${text}</button>`;
    return `<li><b>Hand ${i + 1}, turn ${split.turn}</b>
      <span>You ${watch(me, esc(describe(split.a)))} <b class="${tone(me.results[i].playerScore)}">(${signed(me.results[i].playerScore)})</b>.
      ${esc(rival.name)} ${watch(rival, esc(describe(split.b)))} <b class="${tone(rival.results[i].playerScore)}">(${signed(rival.results[i].playerScore)})</b>.</span></li>`;
  });
  return `<div class="splits"><h3>Where you and ${esc(rival.name)} split</h3><ol>${rows.join('')}</ol></div>`;
}

// Fill in the "Best line" row from a worker, one hand at a time.
function findBestLine(seed, numHands, rules, key, verified, me) {
  stopSolver();
  const row = document.getElementById('bestRow'), note = document.getElementById('bestNote');
  const found = [];
  const show = hand => {
    // The search isn't exhaustive, so a player may have found something better.
    const top = verified.map(p => ({ name: p === me ? 'You' : p.name, score: p.results[hand.index].playerScore, moves: p.moves.split('_')[hand.index] }))
      .reduce((a, b) => (b.score > a.score ? b : a), { name: 'Best line', ...hand });
    found[hand.index] = top;
    const cell = row.children[hand.index + 2];
    cell.innerHTML = `<button type="button" class="hand-cell" aria-label="Watch the best line for hand ${hand.index + 1}"><b class="${tone(top.score)}">${signed(top.score)}</b><small class="tag">watch</small></button>`;
    cell.firstChild.addEventListener('click', () => watchHand({ name: top.name, seed, index: hand.index, rules, moves: top.moves, step: 0 }));
    if (found.filter(Boolean).length < numHands) return;
    const total = found.reduce((a, f) => a + f.score, 0);
    row.children[1].textContent = signed(total);
    note.textContent = me.total === total ? 'You played the best line there is, as far as we can tell.'
      : `You finished ${total - me.total} short of the best line.`;
  };
  const saved = store.get('best.' + key);
  if (saved) return saved.forEach(show);
  const giveUp = () => { stopSolver(); row.remove(); note.remove(); };
  try { solver = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); } catch { return giveUp(); }
  const hands = [];
  solver.onerror = giveUp;
  solver.onmessage = ({ data }) => {
    hands.push(data);
    show(data);
    if (hands.length === numHands) { stopSolver(); store.set('best.' + key, hands); }
  };
  solver.postMessage({ seed, numHands, rules });
}

// ---------- hand replay ----------
function watchHand({ name, seed, index, rules, moves, step }) {
  const { events, frames, result } = reviewHand(seed, index, moves, rules);
  const opener = document.activeElement;
  const box = document.createElement('div');
  box.className = 'overlay';
  box.innerHTML = '<div class="modal watch" role="dialog" aria-modal="true" aria-labelledby="watchTitle" tabindex="-1"></div>';
  const modal = box.firstChild;
  document.body.append(box);
  const last = frames.length - 1;
  const who = e => (e.who === 'bot' ? 'The bot' : name);
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey); window.removeEventListener('hashchange', close); opener?.focus?.(); };
  const go = to => { step = Math.max(0, Math.min(last, to)); draw(); };
  const draw = () => {
    const f = frames[step], prev = events[step - 1], next = events[step];
    const focused = document.activeElement?.dataset?.go;
    const side = (cards, title, isNext) => `<div class="reveal">
      <div class="reveal-head"><b>${esc(title)}</b><span>Deadwood ${analyze(cards).deadwood}</span></div>
      <div class="hand small">${groupsHtml(analyze(cards), { cardAttrs: () => 'tabindex="-1"',
        cardCls: c => [c === f.lastDrawn && isNext ? 'new' : '', next?.type === 'discard' && isNext && c === next.card ? 'selected' : ''].join(' ') })}</div></div>`;
    modal.innerHTML = `
      <div class="watch-head"><div><p class="eyebrow">Hand ${index + 1}</p><h2 id="watchTitle">${esc(name)} vs the bot</h2></div>
        <button type="button" class="btn tiny" data-go="close">Close</button></div>
      ${side(f.bot, 'Bot', next?.who === 'bot')}
      <div class="watch-table"><span>Stock: ${f.stockLeft}</span><span>Discard</span>${f.discardCount ? cardHtml(f.discardTop, { attrs: 'tabindex="-1"' }) : '<div class="card empty"></div>'}</div>
      ${side(f.player, name, next?.who === 'player')}
      <p class="status yours" role="status">${step === last ? `${result.type === 'dead' ? 'The stock ran out' : `${prev.who === 'bot' ? 'The bot' : esc(name)} ${{ gin: 'went gin', bigGin: 'went big gin' }[result.type] ?? 'knocked'}`}. Score: ${signed(result.playerScore)}`
        : prev ? `${esc(who(prev))} ${esc(describe(prev))}.` : 'The deal.'}</p>
      <div class="watch-controls">
        <button type="button" class="btn" data-go="start" ${step === 0 ? 'disabled' : ''}>Start</button>
        <button type="button" class="btn" data-go="back" ${step === 0 ? 'disabled' : ''}>Back</button>
        <span>${step} / ${last}</span>
        <button type="button" class="btn primary" data-go="next" ${step === last ? 'disabled' : ''}>Next</button>
        <button type="button" class="btn" data-go="end" ${step === last ? 'disabled' : ''}>End</button>
      </div>`;
    const target = focused && modal.querySelector(`[data-go="${focused}"]:not(:disabled)`);
    (target || modal).focus();
  };
  const controls = { close, start: () => go(0), back: () => go(step - 1), next: () => go(step + 1), end: () => go(last) };
  const onKey = e => {
    const action = { Escape: 'close', ArrowLeft: 'back', ArrowRight: 'next', Home: 'start', End: 'end' }[e.key];
    if (action) { e.preventDefault(); controls[action](); return; }
    if (e.key !== 'Tab') return; // keep focus inside the dialog
    const stops = [...modal.querySelectorAll('[data-go]:not(:disabled)')];
    const at = stops.indexOf(document.activeElement);
    e.preventDefault();
    stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
  };
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', close);
  box.addEventListener('click', e => {
    if (e.target === box) return close();
    const button = e.target.closest('[data-go]');
    if (button) controls[button.dataset.go]();
  });
  draw();
}

window.addEventListener('hashchange', route);
document.addEventListener('click', e => {
  const a = e.target.closest('a[href="./"]');
  if (a && a.id !== 'newBtn') { e.preventDefault(); setHash(null); route(); }
});
route();
