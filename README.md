# Gin Duel

Gin rummy against a bot, where the real opponent is your friend.

**Play:** https://ashpfife.github.io/gin-duel/

You play a game against the bot, then send a link to someone else. They play the **exact same deck** (same deals, same stock order) against the **same bot**. Instead of trying to beat the bot, each of you is trying to do better against it than the other person.

## How it works

- **Seeded deck.** Every game has a seed. Each hand's deck is shuffled from `seed + hand number` with a deterministic PRNG, so everyone who plays that seed gets identical cards. You and the bot each draw from your own half of the stock, so your next stock card is the same whatever anyone did before it.
- **Deterministic bot.** The bot uses no randomness and only sees what a human opponent would (its own hand, the discard pile, and which discards you picked up). Same deck plus same moves means the same game, so differences in score come from decisions.
- **Skill levels.** New duels are against a Beginner, Regular or Expert bot, and everyone on the same link plays the same one. The daily deck uses the Regular bot from 2026-12-26.
- **Score.** Points you win minus points the bot wins, summed over the hands (1, 3 or 5). Highest score on the deck wins the duel.
- **No server.** The challenge link holds the seed and each player's move log in the URL hash (`#c=…`). When the page opens a link, it **re-plays every move log** against the deck to work out the scores, so a score can't be faked by editing the link. It can't tell who chose the moves, though: someone could play a deck twice, or use a solver.
- **Pass it around.** Anyone who plays from a link gets added to the standings. Send the new link back and everyone sees the updated table.
- **Best line.** After you finish, a solver that can see every card looks for the best possible play on that deck, in a Web Worker. It's the best line found, not a proven maximum.
- **Where you split.** The results show the first choice you and your top rival made differently in each hand. Any hand can be watched step by step.
- **Luck-free score.** An estimate of each score without lucky or unlucky stock draws. It's for interest only; the total decides the duel.
- **Daily deck.** Everyone who plays on the same day gets the same 3-hand deck, picked in advance so every hand can be won and careful play pays off. Decks are picked up to the end of 2027; after that they're just random.
- Games in progress are saved in `localStorage`, so a refresh picks up where you left off and doesn't re-deal.

## Rules (standard gin rummy)

- 10 cards each. On your turn, draw from the stock or take the top discard, then discard one card. You can't throw back a card you just took from the discard pile.
- Melds are sets (3–4 of a rank) or runs (3+ in a suit, ace low). The game arranges your hand into the best melds automatically. Unmelded cards are deadwood (A = 1, face cards = 10).
- **Knock** with 10 or less deadwood. The defender lays off cards onto the knocker's melds, and the knocker scores the difference.
- **Gin** (0 deadwood) scores 25 + the opponent's deadwood, with no lay-offs.
- **Big gin** (all 11 cards melded after a draw) ends the hand without a discard and scores 31 + the opponent's deadwood, with no lay-offs.
- **Undercut**: if the defender's deadwood is less than or equal to the knocker's, the defender scores 25 + the difference.
- If the stock gets down to 2 cards, the hand is dead and nobody scores.

## Running locally

It's a static site with no build step or dependencies. ES modules need to be served over HTTP:

```bash
npm start          # serves on http://localhost:5173
```

## Tests

```bash
npm test
```

The tests check the meld and lay-off maths against brute-force versions, and that re-playing (or resuming) a move log reproduces the live game exactly. They also replay recorded games for every rules version.

## Changing the bot, the deal or the scoring

Links replay move logs, so changing any of these would break links people have already sent. Each link carries a rules version, and published versions never change. To make a change:

1. Add a new version to `RULES` in `js/engine.js`, with its own copy of whatever changes, and raise `LATEST_RULES`.
2. Run `node tools/record-golden.js` to record games for it in `test/golden`.
3. Don't edit `js/bot.js`, `js/legacy.js`, released settings in `js/bots.js`, or existing recordings.
4. In a bot, avoid `Math.pow`, `Math.exp` and similar: browsers can round them differently, and replays would disagree.

| Rules | What's different |
| --- | --- |
| 1 | Both sides share one stock pile, and lay-offs are occasionally scored too high |
| 2 | Separate stock piles, exact lay-offs |
| 3 | Beginner bot: collects pairs, grabs hopeful discards, ignores what you take |
| 4 | Regular bot: counts cards and watches what you take, but knocks as soon as it can |
| 5 | Expert bot: plays the odds, guards its discards, and waits for gin when it's close |
| 6, 7, 8 | Beginner, Regular and Expert with big gin |

At every level, a bot with no draws left throws its highest loose card, and on its last turn it knocks if it can. The levels were set by simulation (`node tools/measure-bots.js`), not from records of real players.

## Tools

| Command | What it does |
| --- | --- |
| `node tools/curate-daily.js 2028-01-01 30` | Picks daily decks; append the output to `SALTS` in `js/daily.js` |
| `node tools/measure-bots.js` | Plays the bots against players like each other, to compare their strength |
| `node tools/fit-luck.js` | Refits the luck estimate |
| `node tools/measure-luck.js` | Checks whether the luck-free score favours the better player |

## Project layout

| File | What it does |
| --- | --- |
| `js/rng.js` | Seeded PRNG + shuffle |
| `js/cards.js` | Card encoding, labels, move-log characters |
| `js/melds.js` | Best-meld search, deadwood, lay-offs |
| `js/bot.js` | The original bot (rules 1 and 2) |
| `js/bots.js` | The Beginner, Regular and Expert bots |
| `js/engine.js` | Hand/match rules, scoring, replay and resume |
| `js/legacy.js` | Rules 1 lay-off scoring, for old links |
| `js/share.js` | Challenge-link encoding and score verification |
| `js/solver.js`, `js/worker.js` | Best-line search, and the worker it runs in |
| `js/review.js` | Hand replays and finding where two players split |
| `js/luck.js` | Luck estimate |
| `js/daily.js` | Daily deck choice |
| `js/app.js` | UI |

## Hosting

Served by GitHub Pages from the `main` branch (root folder). Any push to `main` redeploys it.
