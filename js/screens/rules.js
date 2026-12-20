// How to play, scoring, the bots, and keyboard shortcuts.
import { mount } from '../shell.js';
import { PERSONAS } from '../personas.js';
import { esc, avatarHtml, rulesHtml } from '../ui.js';

export function render() {
  mount(`
  <section class="panel rules-page deco">
    <p class="eyebrow">The house rules</p>
    <h1>How Gin Duel works</h1>
    <p class="lede">Standard two-player gin rummy against a bot, with a twist: every deck can be replayed. Everyone who plays a deck gets the same deal, the same stock order and the same bot. The bot is deterministic, so a different score comes down to the decisions each player made.</p>

    <h3 class="rule-title"><span>The game</span></h3>
    ${rulesHtml()}

    <h3 class="rule-title"><span>Ways to play</span></h3>
    <ul class="rules-list">
      <li><b>The Daily Deal</b>: one deck a day for everyone, 3 hands, against that day’s bot. One attempt, no coaching. Signed-in players go on the daily leaderboard and the seven-day table.</li>
      <li><b>Custom Duel</b>: pick a bot and a length, play, then send the link. Friends who open it play your exact deck, and everyone’s score lands in one set of standings.</li>
      <li><b>The Coach</b> suggests a move from the hard bot’s point of view in custom games. Using it is allowed, but your standings show you were coached.</li>
      <li><b>Replays</b>: watch any of your finished games move by move. You can also watch other players’ games on a deck once you’ve played that deck yourself.</li>
    </ul>

    <h3 class="rule-title"><span>Your opponents</span></h3>
    <div class="persona-list">
      ${['easy', 'medium', 'hard'].map(l => {
        const p = PERSONAS[l];
        return `<div class="persona ${p.hue}">${avatarHtml(l, 'md')}<div><b>${esc(p.name)}</b> <small>${esc(p.title)} · ${p.difficulty}</small><p>${esc(p.blurb)}</p></div></div>`;
      }).join('')}
    </div>
    <p class="fine">No bot cheats. Each one sees only what you would: its own hand, the discard pile, and which discards you picked up.</p>

    <h3 class="rule-title"><span>Fair play</span></h3>
    <p>Scores are never trusted from the browser. When a game finishes, the server re-plays your moves on the deck and records the score that produces. Saved games can only move forward, so you can’t take a move back.</p>

    <h3 class="rule-title"><span>Keyboard</span></h3>
    <ul class="keys">
      <li><kbd>S</kbd> draw from the stock</li>
      <li><kbd>D</kbd> take the discard</li>
      <li><kbd>←</kbd> <kbd>→</kbd> choose a card</li>
      <li><kbd>Enter</kbd> discard it</li>
      <li><kbd>K</kbd> knock with it</li>
      <li><kbd>H</kbd> ask the coach</li>
      <li><kbd>N</kbd> next hand</li>
    </ul>
  </section>`, { active: 'rules' });
}
