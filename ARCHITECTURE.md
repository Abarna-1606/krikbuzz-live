# Architecture
```mermaid
flowchart LR
  Sim[Ball simulator] --> DB[(Postgres)] --> Hub[WebSocket hub] --> Fans
  Fans --> API[Express API] --> DB
  Sim -. async .-> LLM[Groq]
```
## Data model
users, balls(seq, loop, data), predictions (primary key: user, loop, innings, over), chat.
## Reconnect
Client sends last seq. Server replays newer balls synchronously, then subscribes it, so order holds.
## No invented stats
The LLM only classifies a question; code computes every number. Unknown questions are refused. Commentary is prompted with ball data only (a prompt guard, not a proof).
## Trade-offs and 100k fans
One instance keeps match cache, sockets and rate limits in memory. First to break: fan-out on one event loop and connection limits. Next step: Redis pub/sub, one simulator process, several hub instances. Replay covers the current and previous match only.
