# Gin Duel

Gin rummy against a bot, with friends as the real opponents.

**Play:** https://asherpfeifer.com/gin-duel/ (accounts, daily leaderboard, saved games)
Mirror: https://ashpfife.github.io/gin-duel/ (has no server, so it runs in guest mode: games stay in the browser and challenges go in the link)

## What's in it

- **Three bots.** Lulu (easy) knocks early and takes chances. Fitz (medium) plays solid gin. The Baroness (hard) reads what you pick up and throw away, avoids feeding your melds, and picks the best moment to knock by simulating possible hands.
- **Accounts.** Sign up with a username and password. Your games are saved on the server, so you can resume a game on any device, and your history, stats and achievements stay with you.
- **Daily deck.** One 3-hand game a day on the same deck for everyone, with a leaderboard for the day and for the week. The bot changes from day to day. The coach is off, you get one attempt, and signed-in players' daily decks are kept secret until the game starts.
- **Daily challenges.** After the daily, "Challenge a friend" sends a link with your score to beat. Whoever opens it plays the same day's deck, and afterwards you both see a head-to-head table.
- **Custom duels and challenge links.** Choose a bot and 1, 3 or 5 hands. When you finish, share the link. Whoever opens it plays the exact same deck against the same bot, and the standings show who did better.
- **Replays.** Watch any finished hand move by move, including your rival's hands on a challenge once you've played it yourself.
- **Coach.** Ask for a hint in custom games (H) and the hard bot's logic suggests a move. Hints are counted and shown in the results.
- **Watch the bot play.** Its turn is paced so you can follow it: it thinks, the card it draws flies from the deck or the discard pile to its seat, and the card it throws away flies face up onto the pile, outlined in its colour. A speech bubble beside the bot keeps its last move ("Picked up 7♥ / Threw away K♠") on screen through your turn, and when it knocks you see the knock card land before the score comes up. Bot speed (relaxed, normal, fast) is in your profile.
- **Easy on the eyes.** Cards and buttons size themselves to laptop, tablet and phone screens (portrait or landscape). On a phone the whole game fits on one screen: the table, your hand and the buttons, with no scrolling; the cards shrink a step when a hand needs an extra row. It can be added to an iPhone home screen as an app, with its own icon. The Aa button in the header turns on larger text and cards. Prompts are plain English ("Knock now?"), the game tells you when you can knock or go gin, and a double tap never throws away a winning hand.
- **Profile.** Results against each bot, streaks, achievements, game history, and settings for sound, bot speed and text size.
- Keyboard: `S` draw from the stock, `D` take the discard, arrow keys plus Enter to pick a card, `K` knock, `H` hint, `N` next hand.

## Fair play

- **Seeded decks.** Each hand is shuffled from `seed + hand number` with a deterministic PRNG, so everyone who plays a seed gets the same cards in the same order.
- **Repeatable bots.** A bot sees only what a human opponent would see. Where it uses randomness (easy's mistakes, the hard bot's knock simulation), the random numbers come from the game seed. The same deck and the same moves always give the same game.
- **Server-checked scores.** A game is stored as its move log. The server accepts only additions to the log (no take-backs) and replays the whole log against the deck before it records a result, so editing a score doesn't work. Challenge links made in guest mode hold the move logs in the URL (`#c=…`), and they're replayed when the link is opened.

## Rules (standard gin rummy)

- Each player gets 10 cards. On your turn, draw from the stock or take the top discard, then discard one card. You can't throw back a card you just took from the discard pile.
- Melds are sets (3–4 of a rank) or runs (3+ cards in a suit, ace low). Your hand is arranged into its best melds automatically. Cards outside melds are deadwood (A = 1, face cards = 10).
- **Knock** with 10 or less deadwood. The defender lays off cards onto the knocker's melds, and the knocker scores the difference.
- **Gin** (0 deadwood) scores 25 plus the opponent's deadwood, with no lay-offs.
- **Undercut:** if the defender's deadwood is less than or equal to the knocker's, the defender scores 25 plus the difference.
- If the stock gets down to 2 cards, the hand is dead and nobody scores.
- Your score is the points you win minus the points the bot wins, summed over all hands.

## Architecture

The front end is static ES modules with no build step. The back end is a Cloudflare Worker with one SQLite-backed Durable Object (`GinDuelStore`) holding users, sessions, games, challenges and the daily-deck secret. The engine and bots are the same files on the client and the server.

| Path | What it does |
| --- | --- |
| `js/rng.js`, `js/cards.js`, `js/melds.js` | PRNG, card encoding, meld search, deadwood and lay-offs |
| `js/bot.js` | Easy, medium and hard bots (plus `classic`, the original bot, so old links still check out) |
| `js/engine.js` | Hand and match rules, scoring, hints, replay and resume |
| `js/share.js` | Challenge links that work without a server |
| `js/daily.js`, `js/stats.js` | Daily-deck helpers; stats, streaks, achievements |
| `js/app.js`, `js/shell.js`, `js/screens/*` | Hash router and screens (home, table, results, board, profile, replay, rules) |
| `js/api.js`, `js/session.js`, `js/games.js`, `js/store.js` | API client, sign-in state, saving games (server or `localStorage`) |
| `server/gin.js` | `/api/gin/*` routes and the `GinDuelStore` Durable Object |
| `server/dev-worker.js` | Stand-alone Worker for local development |

Passwords are hashed with PBKDF2-SHA256 (100k iterations, random salt). Sessions use an HttpOnly cookie, and only a hash of the session token is stored.

## Development

```bash
npm install
```

```bash
npm run dev        # wrangler dev: game + API with a local Durable Object, http://localhost:8787
```

```bash
npm test           # engine, bots, links, daily and stats tests
```

```bash
npm run smoke      # API end-to-end test against the running dev server
```

If no API is reachable (for example `npm run start:static` or GitHub Pages), the game runs in guest mode.

## Deploying to asherpfeifer.com

The game is served from the site repo (`ashpfife/asherpfeifer`): static files in `public/gin-duel/`, API in `src/gin-duel.js`, and the site Worker routes `/api/gin/*` to it. To publish changes:

```bash
npm run sync -- ../asherpfeifer
```

```bash
cd ../asherpfeifer && npx wrangler deploy
```

The sync copies the static files and rewrites the server's engine imports to point at the copy in `public/gin-duel/js/`.
