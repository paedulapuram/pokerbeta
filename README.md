# Poker Room

A standalone full-stack Texas Hold'em poker project.

## What It Includes

- Guest, Player, Host, Admin, and dealer system roles.
- Player-only session sign-in/sign-up links for local testing.
- Host/Admin test password protection.
- Masked mode to hide opponent cards and Unmasked mode to reveal them for learning.
- 2 to 9 seats with bot opponents.
- Virtual chips, blinds, betting actions, community cards, showdown evaluation, and next-hand flow.
- Basic win-chance estimates as the hand progresses.

## Run

```bash
npm run dev
```

Open `http://localhost:3000/poker/`.

Player sign-in is session-only for now. Host/Admin testing uses the password `poker-test` by default, or set `POKER_ROLE_PASSWORD` to override it.

To use another port:

```bash
PORT=4000 npm run dev
```

## Test

```bash
npm test
```

## Project Layout

- `index.html`, `styles.css`, and `app.js` contain the browser UI.
- `server.js` serves the Poker UI and exposes the Poker API.
- `src/pokerEngine.js` contains deck creation, table roles, betting rounds, bot turns, hand evaluation, and serialization.
- `tests/pokerEngine.test.js` covers the core Poker rules and table behavior.
