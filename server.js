// Deep Bench: serves the game and relays live lobbies. No dependencies, no database, no accounts.
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const MAX_PER_ROOM = 20, MAX_CONNECTIONS = 1000, MAX_BODY = 20000;

const TYPES = { html: 'text/html; charset=utf-8', json: 'application/json; charset=utf-8' };
const files = {};
for (const f of ['index.html', 'players.json', 'questions.json']) {
  const raw = fs.readFileSync(path.join(__dirname, 'public', f));
  files['/' + f] = { raw, gz: zlib.gzipSync(raw), type: TYPES[f.split('.').pop()], tag: '"' + crypto.createHash('sha1').update(raw).digest('hex') + '"' };
}
files['/'] = files['/index.html'];

const rooms = new Map();  // room code -> Map(private key -> peer)
const byKey = new Map();  // private key -> peer
const write = (peer, msg) => peer.res.write('data: ' + JSON.stringify(msg) + '\n\n');
function tell(peer, msg) { for (const p of rooms.get(peer.room)?.values() || []) if (p !== peer) write(p, msg); }
function drop(peer) {
  if (byKey.get(peer.key) !== peer) return;
  byKey.delete(peer.key);
  tell(peer, { bye: peer.id });
  const r = rooms.get(peer.room);
  r?.delete(peer.key);
  if (r && !r.size) rooms.delete(peer.room);
}

// Leaderboards: finished games per crew, in memory. Players' browsers hold copies and send back whatever is missing.
const crews = new Map();  // crew id -> { name, nt, games: Map(game id -> game), used }
const MAX_CREWS = 1000, MAX_GAMES = 400, MAX_LB = 300000;
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const text = (s, n) => String(s).replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e]/g, '').trim().slice(0, n);
function cleanGame(g) {
  if (!g || typeof g.id !== 'string' || !/^[a-z0-9]{5}$/.test(g.id) || !Number.isFinite(g.t) || g.t < 1.79e12 || g.t > Date.now() + 864e5) return null;
  if (!Array.isArray(g.p) || g.p.length < 2 || g.p.length > 10) return null;
  const p = [];
  for (const x of g.p) {
    if (!Array.isArray(x) || typeof x[0] !== 'string' || !text(x[0], 16)) return null;
    const [n, y, c, h, q] = x;
    if (!int(q, 1, 20) || !int(h, 0, q) || !int(c, 0, h) || !int(y, 0, h * 100)) return null;
    p.push([text(n, 16), y, c, h, q]);
  }
  return { id: g.id, t: Math.round(g.t), p };
}
function boardOf(id) { const c = crews.get(id); if (c) c.used = Date.now(); return { name: c?.name || '', nt: c?.nt || 0, games: c ? [...c.games.values()] : [] }; }
function addGames(m) {
  let c = crews.get(m.crew);
  if (!c) {
    if (crews.size >= MAX_CREWS) crews.delete([...crews].sort((a, b) => a[1].used - b[1].used)[0][0]);
    crews.set(m.crew, c = { name: '', nt: 0, games: new Map(), used: 0 });
  }
  c.used = Date.now();
  if (Number.isFinite(m.nt) && m.nt > c.nt && m.nt < Date.now() + 864e5 && typeof m.name === 'string') { c.nt = m.nt; c.name = text(m.name, 24); }
  for (const g of (Array.isArray(m.games) ? m.games : []).slice(0, MAX_GAMES)) { const k = cleanGame(g); if (k && !c.games.has(k.id)) c.games.set(k.id, k); }
  if (c.games.size > MAX_GAMES) c.games = new Map([...c.games].sort((a, b) => a[1].t - b[1].t).slice(-MAX_GAMES));
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/rt' && req.method === 'GET') {
    const room = url.searchParams.get('room') || '', key = url.searchParams.get('key') || '';
    if (!/^[a-z0-9-]{3,40}$/.test(room) || !/^[a-z0-9]{16,40}$/.test(key)) { res.writeHead(400).end(); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
    const old = byKey.get(key);
    if (old) { drop(old); old.res.end(); }
    if ((rooms.get(room)?.size || 0) >= MAX_PER_ROOM || byKey.size >= MAX_CONNECTIONS) { res.end('data: {"full":1}\n\n'); return; }
    const peer = { id: crypto.randomBytes(6).toString('hex'), key, room, res, state: {} };
    if (!rooms.has(room)) rooms.set(room, new Map());
    write(peer, { you: peer.id, all: [...rooms.get(room).values()].map(p => [p.id, p.state]) });
    rooms.get(room).set(key, peer);
    byKey.set(key, peer);
    res.on('close', () => drop(peer));
    return;
  }
  if (url.pathname === '/rt' && req.method === 'POST') {
    let body = '', big = false;
    req.setEncoding('utf8');
    req.on('data', d => { if (big) return; body += d; if (body.length > MAX_BODY) { big = true; res.writeHead(413).end(); } });
    req.on('end', () => {
      if (big) return;
      let m; try { m = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
      const peer = byKey.get(m?.key);
      if (!peer || !m.presence || typeof m.presence !== 'object') { res.writeHead(peer ? 400 : 409).end(); return; }
      peer.state = m.presence;
      tell(peer, { p: peer.id, d: peer.state });
      res.writeHead(204).end();
    });
    return;
  }
  if (url.pathname === '/status') { // how many people are in lobbies, so updates can wait for a quiet moment
    res.writeHead(200, { 'content-type': TYPES.json, 'cache-control': 'no-store' }).end(JSON.stringify({ lobbies: rooms.size, players: byKey.size }));
    return;
  }
  if (url.pathname === '/lb' && req.method === 'GET') {
    const id = url.searchParams.get('crew') || '';
    if (!/^[a-z0-9]{12}$/.test(id)) { res.writeHead(400).end(); return; }
    res.writeHead(200, { 'content-type': TYPES.json, 'cache-control': 'no-store' }).end(JSON.stringify(boardOf(id)));
    return;
  }
  if (url.pathname === '/lb' && req.method === 'POST') {
    let body = '', big = false;
    req.setEncoding('utf8');
    req.on('data', d => { if (big) return; body += d; if (body.length > MAX_LB) { big = true; res.writeHead(413).end(); } });
    req.on('end', () => {
      if (big) return;
      let m; try { m = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
      if (!m || !/^[a-z0-9]{12}$/.test(m.crew)) { res.writeHead(400).end(); return; }
      addGames(m); res.writeHead(204).end();
    });
    return;
  }
  const f = files[url.pathname];
  if (!f || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return; }
  if (req.headers['if-none-match'] === f.tag) { res.writeHead(304).end(); return; }
  const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const h = { 'content-type': f.type, etag: f.tag, 'cache-control': 'no-cache', vary: 'accept-encoding', 'x-content-type-options': 'nosniff' };
  if (gz) h['content-encoding'] = 'gzip';
  res.writeHead(200, h).end(req.method === 'HEAD' ? undefined : gz ? f.gz : f.raw);
}).listen(PORT, () => console.log('Deep Bench is running on port ' + PORT));

// Keeps connections open through hosting proxies.
setInterval(() => { for (const p of byKey.values()) p.res.write(': hi\n\n'); }, 15000);
