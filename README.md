# Krikbuzz Live

A real-time cricket match centre: live scoreboard, ball-by-ball feed with AI commentary, over predictions and leaderboard, fan chat with AI moderation, and "Ask the match".

A built-in simulator drives an always-live demo match (`demo`, RCB v MI), one ball every 2.5 seconds, looping forever.

## Run locally
Needs Node 22.13+.

    npm install
    npm test
    npm start        # http://localhost:3000

## Environment variables
| Name | Purpose |
|---|---|
| `PORT` | HTTP port (default 3000) |
| `SECRET` | Signs login tokens. Set a long random value in production |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Creates the admin account at startup |
| `DB_PATH` | SQLite file path (use a persistent disk in production) |
| `LLM_API_KEY`, `LLM_MODEL`, `LLM_URL` | Optional OpenAI-compatible LLM (default URL is Groq). Without them, template commentary and keyword rules are used |

## API
`GET /api/health`, `POST /api/auth/signup|login`, `GET /api/matches`, `GET /api/matches/:id/balls?since=`, WebSocket `/ws?matchId=&since=`, `POST /api/matches/:id/predictions|chat|ask`, `GET /api/matches/:id/leaderboard`, `POST /api/matches/:id/simulate` (admin only).

## Pages
`/` home and login, `/match` live match centre.

## Extras
Voice "Ask the match" (speech in, spoken answer), read-commentary-aloud, live fans-watching counter, emoji reactions, confetti on sixes, AI innings summary with 3 highlights (numbers checked against the data), installable PWA with an offline last-known scorecard, one-year logins that survive a database reset.

## Up next
`GET /api/matches` also returns `upcoming`: demo fixtures for the next evenings. A real fixtures API would replace the list in `server.js`.

## Win table
`GET /api/matches/:id/standings` returns played, won, lost, tied and win % for the two teams, plus the latest results. A match is two innings, and the winner has the higher total.

## Recaps
`GET /api/matches/:id/recaps` returns AI summaries, 3 highlights each, for finished innings and finished matches. The AI only rewords facts computed in code, and a line with a new number is rejected.

## Tests
`npm test` runs unit tests for scoring and contract tests that start the server and call the API and WebSocket.

## Not built yet
Redis scaling across instances, push notifications for wickets.
