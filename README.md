# Krikbuzz Live

A live cricket match centre with predictions, fan chat and AI.

**Live:** https://krikbuzz-live-sqwg.onrender.com

Note: hosted on a free plan. If idle, the first load can take about a minute.

## Features
- Always-live demo match with a ball every 2.5 seconds over WebSocket
- Missed balls are replayed on reconnect using `seq`
- Over predictions and a leaderboard
- Fan chat with rate limit and moderation
- AI commentary and "Ask the match"

## Tech stack
Node.js, Express, ws, PostgreSQL (Supabase), Groq LLM, Render

## Setup
1. Install Node.js 20 or later.
2. Run `npm install`
3. Copy `.env.example` to `.env` and fill in the values.
4. Run `node --env-file=.env server.js`
5. Open http://localhost:3000

Run tests with `npm test`.

## Test logins
- Demo fan: `demo@krikbuzz.com` / `demo12345`
- Admin: set by the `ADMIN_EMAIL` and `ADMIN_PASSWORD` environment variables

## Feature status
- M1 to M7: implemented
- AI commentary: some balls use a short template line because of free LLM limits
- Not done: G1 (Redis scaling), G2 (innings summary), bonus features, contract tests
- Not yet load tested with 50 clients
- Overs are numbered from 1, with 5 overs per innings

## AI usage log
- Initial code, documentation and unit tests were generated with Claude (Anthropic).
- I set up the database, API keys and deployment, and tested the app manually.
- At runtime, a Groq LLM is used for commentary, moderation and question classification.