# Krikbuzz Live walkthrough

## Run
1. Install Node 22.13+, then `npm install`, `npm test`, `npm start`. Open http://localhost:3000
2. Set `SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`; for AI set `LLM_API_KEY` and `LLM_MODEL` (a current Groq model). Without a key, templates and keyword rules are used.

## Flow
Simulator (every 2.5 s) → SQLite → WebSocket fan-out → phone. AI commentary follows as a second message.

## Questions they will ask
**Reconnect:** the client sends its last `seq`. The server replays newer balls and subscribes the socket in one synchronous block, so nothing slips between. The client ignores repeats.

**Invented stats:** in Ask the match, the model only picks a category; code computes every number, and unknown categories are refused. Commentary is different: the prompt limits it to ball data, but that is not a guarantee. The templates are the strict option.

**100,000 fans:** first limit is the single Node process (sockets, memory, fan-out loop), then reconnect storms replaying from SQLite. Fix: several socket servers behind a load balancer, one simulator publishing to Redis, Postgres, a cache of recent balls, and reconnect delays with jitter. Replay then needs buffering while it reads, because the database is async.

## Deploy
Use an always-on host with a persistent disk; set `DB_PATH` to that disk. Run one instance only.

## Before submitting
Test with 50 clients on the live link. Add API contract tests and commit in small steps.

## Not included yet
Redis scaling, innings summary, bonus features, contract tests.
