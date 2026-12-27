import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import pg from 'pg';
import { WebSocketServer } from 'ws';
import { bucketOf, points, nextScore } from './logic.js';
import { llm, isAbusive, template, ask } from './ai.js';

const { DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, PORT = 3000 } = process.env;
if (!DATABASE_URL || !JWT_SECRET) throw new Error('Set DATABASE_URL and JWT_SECRET');
const db = new pg.Pool({ connectionString: DATABASE_URL, ssl: /localhost/.test(DATABASE_URL) ? false : { rejectUnauthorized: false } });
const q = async (sql, args) => (await db.query(sql, args)).rows;
await q(`
create table if not exists users(id serial primary key, email text unique not null, name text not null, pass text not null, role text not null default 'fan', score int not null default 0);
create table if not exists balls(seq int primary key, loop int not null, data jsonb not null);
create table if not exists predictions(user_id int references users, loop int, innings int, over int, bucket text, points int, primary key(user_id,loop,innings,over));
create table if not exists chat(id serial primary key, user_id int references users, text text, at timestamptz default now());`);

// auth
const hash = (p, salt = crypto.randomBytes(16).toString('hex')) => `${salt}:${crypto.scryptSync(p, salt, 32).toString('hex')}`;
const verify = (p, stored) => crypto.timingSafeEqual(Buffer.from(hash(p, stored.split(':')[0])), Buffer.from(stored));
const sign = body => crypto.createHmac('sha256', JWT_SECRET).update(body).digest('base64url');
const session = u => {
  const body = Buffer.from(JSON.stringify({ id: u.id, exp: Date.now() + 7 * 864e5 })).toString('base64url');
  return { token: `${body}.${sign(body)}`, user: { id: u.id, email: u.email, name: u.name, role: u.role } };
};
if (ADMIN_EMAIL && ADMIN_PASSWORD) await q(`insert into users(email,name,pass,role) values($1,'Admin',$2,'admin') on conflict(email) do nothing`, [ADMIN_EMAIL.toLowerCase(), hash(ADMIN_PASSWORD)]);
const wrap = fn => (req, res, next) => fn(req, res, next).catch(next);
const fail = (res, code, error) => res.status(code).json({ error });
const auth = wrap(async (req, res, next) => {
  const [body, sig] = (req.headers.authorization || '').replace('Bearer ', '').split('.');
  if (!body || sig !== sign(body)) return fail(res, 401, 'Log in first');
  const { id, exp } = JSON.parse(Buffer.from(body, 'base64url'));
  [req.user] = await q('select * from users where id=$1', [id]);
  if (!req.user || exp < Date.now()) return fail(res, 401, 'Session expired');
  next();
});

// match state, restored from the database after a restart
const OVERS = 5;
const TEAMS = [['Rohan', 'Vikram', 'Arjun', 'Kabir', 'Dev', 'Imran', 'Sanjay', 'Nikhil', 'Ajay', 'Farhan', 'Kiran'],
  ['Karthik', 'Surya', 'Manoj', 'Rahul', 'Ishan', 'Varun', 'Deepak', 'Yash', 'Harish', 'Naveen', 'Pranav']];
let cache = (await q('select data from balls order by seq')).map(r => r.data);
let st = cache.at(-1)?.state;
const fresh = (loop, innings = 1, target = null) => ({ loop, innings, target, runs: 0, balls: 0, wickets: 0, striker: 0, other: 1, next: 2 });
st ||= fresh(1);
let seq = cache.at(-1)?.seq || 0;
const clients = new Set();
const send = msg => { const s = JSON.stringify(msg); for (const c of clients) if (c.readyState === 1) c.send(s); };
let lastAI = 0, aiCount = 0, aiDay = '';
async function commentate(ball) {
  const day = new Date().toDateString();
  if (day !== aiDay) { aiDay = day; aiCount = 0; }
  if (!clients.size || aiCount >= 600 || Date.now() - lastAI < 2500) return; // free-tier limits: template stays
  lastAI = Date.now(); aiCount++;
  const { batter, bowler, runs, extra, extraRuns, wicket } = ball;
  const line = await llm('Write one short cricket commentary line using only this JSON. Add no statistics or facts.', JSON.stringify({ batter, bowler, runs, extra, extraRuns, wicket }));
  if (!line) return;
  ball.commentary = line;
  await q('update balls set data=$2 where seq=$1', [ball.seq, ball]);
  send({ type: 'commentary', seq: ball.seq, commentary: line });
}
async function settle(loop, innings, over) {
  const runs = cache.filter(b => b.loop === loop && b.innings === innings && b.over === over).reduce((n, b) => n + b.runs + b.extraRuns, 0);
  const actual = bucketOf(runs);
  for (const p of await q('select * from predictions where loop=$1 and innings=$2 and over=$3 and points is null', [loop, innings, over])) {
    const pts = points(p.bucket, actual);
    await q(`with x as (update predictions set points=$5 where user_id=$1 and loop=$2 and innings=$3 and over=$4 and points is null returning user_id)
      update users set score=score+$5 where id in (select user_id from x)`, [p.user_id, loop, innings, over, pts]);
  }
  send({ type: 'leaderboard' });
}
let busy = false;
async function bowl() {
  if (busy) return; busy = true;
  try {
    const over = Math.floor(st.balls / 6) + 1;
    const r = Math.random();
    const extra = r < .04 ? 'wide' : r < .06 ? 'noball' : null;
    const wicket = !extra && r > .93;
    const runs = extra || wicket ? 0 : [0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 4, 4, 6][Math.floor(Math.random() * 13)];
    const d = { runs, extra, extraRuns: extra ? 1 : 0, wicket };
    const score = nextScore(st, d);
    const n = { ...st, runs: score.runs, balls: score.balls, wickets: score.wickets };
    if (wicket) n.striker = n.next++;
    const overDone = !extra && n.balls % 6 === 0;
    if ((runs % 2 === 1) !== overDone) [n.striker, n.other] = [n.other, n.striker];
    const done = n.balls >= OVERS * 6 || n.wickets >= 10 || (n.target && n.runs >= n.target);
    const state = !done ? n : n.innings === 1 ? fresh(n.loop, 2, n.runs + 1) : fresh(n.loop + 1);
    const ball = { type: 'ball', matchId: 'demo', seq: seq + 1, loop: st.loop, innings: st.innings, over, target: st.target,
      batter: TEAMS[st.innings - 1][st.striker], bowler: TEAMS[2 - st.innings][10 - (over - 1) % 5], ...d, score, state };
    ball.commentary = template(ball);
    await q('insert into balls values($1,$2,$3)', [ball.seq, ball.loop, ball]);
    seq++; cache.push(ball); send(ball);
    const ended = st; st = state;
    if (overDone || done) await settle(ended.loop, ended.innings, over);
    if (state.loop !== ended.loop) { // keep the previous match for replay, drop older ones
      await q('delete from balls where loop < $1', [ended.loop]);
      cache = cache.filter(b => b.loop >= ended.loop);
    }
    commentate(ball).catch(console.error); // never awaited: the feed is not blocked
  } catch (e) {
    console.error(e);
    if (e.code === '23505') { // another instance wrote this seq: reload from the database
      const rows = (await q('select data from balls order by seq')).map(r => r.data);
      rows.filter(b => b.seq > seq).forEach(send);
      cache = rows; seq = rows.at(-1).seq; st = rows.at(-1).state;
    }
  } finally { busy = false; }
}

const app = express();
app.use(express.json({ limit: '10kb' }), express.static('public'));
app.get('/api/health', (_, res) => res.json({ status: 'ok' }));
app.post('/api/auth/signup', wrap(async (req, res) => {
  const { email, password, name } = req.body || {};
  if (![email, password, name].every(v => typeof v === 'string' && v.trim()) || !email.includes('@') || password.length < 6) return fail(res, 400, 'Valid email, name and 6+ character password needed');
  const [u] = await q('insert into users(email,name,pass) values($1,$2,$3) on conflict(email) do nothing returning *', [email.toLowerCase(), name.slice(0, 40), hash(password)]);
  u ? res.status(201).json(session(u)) : fail(res, 409, 'Email already registered');
}));
app.post('/api/auth/login', wrap(async (req, res) => {
  const { email, password } = req.body || {};
  const [u] = await q('select * from users where email=$1', [String(email).toLowerCase()]);
  u && verify(String(password), u.pass) ? res.json(session(u)) : fail(res, 401, 'Wrong email or password');
}));
app.get('/api/matches', (_, res) => res.json({ matches: [{ id: 'demo', title: 'Chennai Chargers v Mumbai Mariners', status: 'live', innings: st.innings }] }));
app.use('/api/matches/:id', (req, res, next) => req.params.id === 'demo' ? next() : fail(res, 404, 'Match not found'));
const m = '/api/matches/:id';
app.get(`${m}/balls`, (req, res) => res.json({ balls: cache.filter(b => b.seq > (Number(req.query.since) || 0)) }));
app.post(`${m}/predictions`, auth, wrap(async (req, res) => {
  const { innings, over, bucket } = req.body || {};
  if (![1, 2].includes(innings) || !Number.isInteger(over) || over < 1 || over > OVERS || !['0-5', '6-10', '11+'].includes(bucket)) return fail(res, 400, 'Invalid prediction');
  const started = Math.ceil(st.balls / 6); // a wide before the first legal ball also starts the over
  const bowled = cache.some(b => b.loop === st.loop && b.innings === innings && b.over === over);
  if (innings < st.innings || bowled || (innings === st.innings && over <= started)) return fail(res, 409, 'This over is locked');
  const rows = await q('insert into predictions(user_id,loop,innings,over,bucket) values($1,$2,$3,$4,$5) on conflict do nothing returning *', [req.user.id, st.loop, innings, over, bucket]);
  rows.length ? res.status(201).json({ prediction: rows[0] }) : fail(res, 409, 'You already predicted this over');
}));
app.get(`${m}/leaderboard`, wrap(async (_, res) => res.json({ leaderboard: await q(`select name, score from users where role='fan' order by score desc, id limit 20`) })));
const hits = new Map();
app.post(`${m}/chat`, auth, wrap(async (req, res) => {
  const text = String(req.body?.text || '').trim();
  if (!text || text.length > 280) return fail(res, 400, 'Message must be 1 to 280 characters');
  const recent = (hits.get(req.user.id) || []).filter(t => Date.now() - t < 10000);
  if (recent.length >= 5) return fail(res, 429, 'Slow down: 5 messages per 10 seconds');
  hits.set(req.user.id, [...recent, Date.now()]);
  if (await isAbusive(text)) return fail(res, 422, 'Message blocked by moderation');
  await q('insert into chat(user_id,text) values($1,$2)', [req.user.id, text]);
  send({ type: 'chat', name: req.user.name, text });
  res.status(201).json({ ok: true });
}));
app.get(`${m}/chat`, wrap(async (_, res) => res.json({ messages: (await q('select u.name, c.text from chat c join users u on u.id=c.user_id order by c.id desc limit 30')).reverse() })));
app.post(`${m}/ask`, wrap(async (req, res) => {
  const question = String(req.body?.question || '').trim().slice(0, 200);
  if (!question) return fail(res, 400, 'Ask a question');
  res.json({ answer: await ask(question, cache.filter(b => b.loop === st.loop || (st.balls === 0 && st.innings === 1 && b.loop === st.loop - 1))) });
}));
app.post(`${m}/simulate`, auth, wrap(async (req, res) => {
  if (req.user.role !== 'admin') return fail(res, 403, 'Admin only');
  await bowl();
  res.json({ ok: true, seq });
}));
app.use((err, _, res, __) => { console.error(err); fail(res, err.status || 500, 'Something went wrong'); });

const server = http.createServer(app);
new WebSocketServer({ server, path: '/ws' }).on('connection', (ws, req) => {
  const p = new URL(req.url, 'http://x').searchParams;
  if (p.get('matchId') !== 'demo') return ws.close(1008, 'Unknown match');
  // synchronous replay then subscribe: no live ball can slip in between
  if (p.has('since')) for (const b of cache) if (b.seq > Number(p.get('since'))) ws.send(JSON.stringify(b));
  clients.add(ws);
  ws.on('close', () => clients.delete(ws));
  ws.on('error', () => clients.delete(ws));
});
setInterval(bowl, 2500);
server.listen(PORT, () => console.log(`Krikbuzz Live on ${PORT}`));