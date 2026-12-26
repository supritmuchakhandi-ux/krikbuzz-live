# Architecture

    Simulator (every 2.5 s) -> SQLite (balls, seq) -> WebSocket fan-out -> browsers
                                      |-> LLM commentary (async, never blocks the feed)

## Single process
One Node process serves the pages, the REST API and the WebSocket hub. SQLite (`node:sqlite`) stores users, balls, predictions and chat.

## Live feed and replay
Every ball is stored with an auto-increment `seq` that never resets, so it keeps rising across innings, loops and restarts. The scoreboard (runs, wickets, legal-ball overs, run rate) is computed when the ball is stored and travels with it.

## Reconnect
The client connects with its last `seq`. The server sends all newer balls in order and adds the socket to the broadcast set in the same synchronous block, so no ball can fall in between. The client ignores any `seq` it already has.

## Predictions
One per user per (innings, over), enforced by a unique key. Only the next over can be predicted, which locks an over once it starts. Scored when the over ends: 10 for the right bucket, 3 for an adjacent one.

## AI and guardrails
- Commentary: a template line is stored and sent at once. The LLM line follows asynchronously and replaces it. A timeout or error keeps the template.
- Ask the match: the LLM only classifies the question into a fixed list. Code computes every number from stored balls, and anything else is refused.
- Moderation: a word list plus an LLM check. Abuse returns HTTP 422. Chat is limited to 5 messages per 10 seconds per user.

## At 100,000 fans
First limits: one process for sockets and broadcast, and reconnect storms reading SQLite. Plan: several socket servers behind a load balancer, one simulator publishing through Redis pub/sub, Postgres, a cache of recent balls, and jittered reconnects.

## Trade-offs
SQLite and a single instance keep setup simple, but cannot scale out. Hosting needs a persistent disk.
