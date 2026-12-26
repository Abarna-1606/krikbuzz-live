# Krikbuzz Live
## Setup
Node 20+, Postgres. `npm install`, copy `.env.example` to `.env`, then `node --env-file=.env server.js`. Tests: `npm test`.
## Test logins
Demo fan: demo@krikbuzz.com / demo12345
Admin: set by ADMIN_EMAIL / ADMIN_PASSWORD environment variables.
## Feature status (verify on your deployment before submitting)
M1-M7 implemented. Not done: G1, G2, bonus, contract tests. Overs are 1-based, 5 per innings.
## AI usage log
- Initial code, docs and unit tests generated with Claude (Anthropic). Add your own changes here.
- Runtime: Groq LLM for commentary, moderation and question classification.
