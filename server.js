// Deep Bench: serves the game and relays live lobbies. No dependencies, no database, no accounts.
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const MAX_PER_ROOM = 12, MAX_CONNECTIONS = 1000, MAX_BODY = 6000;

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
