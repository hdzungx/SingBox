const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const yts = require('yt-search');

const PORT = process.env.PORT || 3000;
const MAX_QUEUE = 50;
const GRACE_MS = 10 * 60 * 1000;
const CACHE_MS = 6 * 60 * 60 * 1000;
const EMBED_MS = 24 * 60 * 60 * 1000;
const EMBED_TIMEOUT_MS = 1500;
const EMBED_BUDGET_MS = 2000;
const SEARCH_RAW = 12;
const SEARCH_MAX = 15;
const CODE_RE = /^\d{4}$/;
const VID_RE = /^[\w-]{6,20}$/;

const app = express();
app.set('trust proxy', true);
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const rooms = new Map();

const newCode = () => {
  let code;
  do {
    code = String(Math.floor(1000 + Math.random() * 9000));
  } while (rooms.has(code));
  return code;
};

const clip = (v, n) => String(v ?? '').slice(0, n);

const sendTo = (ws, obj) => {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
};

const snapshot = room => ({
  type: 'state',
  queue: room.queue,
  current: room.current,
  playing: room.playing,
  tvOnline: Boolean(room.tv)
});

const broadcast = room => {
  const msg = JSON.stringify(snapshot(room));
  if (room.tv && room.tv.readyState === 1) room.tv.send(msg);
  room.controllers.forEach(c => { if (c.readyState === 1) c.send(msg); });
};

const advance = room => {
  room.current = room.queue.shift() || null;
  room.playing = false;
  broadcast(room);
};

const destroyRoom = code => {
  const room = rooms.get(code);
  if (!room) return;
  clearTimeout(room.expire);
  room.controllers.forEach(c => {
    sendTo(c, { type: 'error', message: 'Phòng đã đóng', fatal: true });
    c.close();
  });
  if (room.tv) room.tv.close();
  rooms.delete(code);
};

const handleController = (ws, room, m) => {
  switch (m.type) {
    case 'add': {
      const s = m.song;
      if (!s || !VID_RE.test(String(s.videoId))) return;
      if (room.queue.length >= MAX_QUEUE) {
        sendTo(ws, { type: 'error', message: 'Hàng chờ đã đầy' });
        return;
      }
      const videoId = String(s.videoId);
      if ([room.current, ...room.queue].some(x => x && x.videoId === videoId)) return;
      room.queue.push({
        id: crypto.randomUUID(),
        videoId,
        title: clip(s.title, 200),
        thumb: clip(s.thumb, 300),
        channel: clip(s.channel, 100),
        duration: clip(s.duration, 20),
        mode: s.mode === 'music' ? 'music' : 'karaoke'
      });
      if (!room.current) advance(room);
      else broadcast(room);
      return;
    }
    case 'promote': {
      const i = room.queue.findIndex(s => s.id === m.id);
      if (i <= 0) return;
      const [song] = room.queue.splice(i, 1);
      room.queue.unshift(song);
      broadcast(room);
      return;
    }
    case 'remove':
      room.queue = room.queue.filter(s => s.id !== m.id);
      broadcast(room);
      return;
    case 'reorder': {
      const i = room.queue.findIndex(s => s.id === m.id);
      if (i < 0) return;
      const [song] = room.queue.splice(i, 1);
      const j = room.queue.findIndex(s => s.id === m.beforeId);
      room.queue.splice(j < 0 ? room.queue.length : j, 0, song);
      broadcast(room);
      return;
    }
    case 'skip':
      if (room.current && room.current.id === m.id) advance(room);
      return;
    case 'control':
      if (m.action === 'toggle') sendTo(room.tv, { type: 'control', action: 'toggle' });
      return;
  }
};

const handleTv = (room, m) => {
  switch (m.type) {
    case 'ended':
      if (room.current && room.current.id === m.id) advance(room);
      return;
    case 'playstate':
      room.playing = Boolean(m.value);
      broadcast(room);
      return;
  }
};

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', console.error);

  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.type !== 'string') return;

    if (m.type === 'create') {
      const code = clip(m.code, 4);
      const saved = CODE_RE.test(code) ? rooms.get(code) : null;
      if (saved && m.secret && m.secret === saved.secret) {
        clearTimeout(saved.expire);
        saved.expire = null;
        saved.tv = ws;
        ws.ctx = { code: saved.code, role: 'tv' };
        sendTo(ws, { type: 'created', code: saved.code, secret: saved.secret });
        broadcast(saved);
        return;
      }
      const fresh = newCode();
      const secret = crypto.randomBytes(16).toString('hex');
      const room = {
        code: fresh,
        secret,
        tv: ws,
        controllers: new Set(),
        queue: [],
        current: null,
        playing: false,
        expire: null
      };
      rooms.set(fresh, room);
      ws.ctx = { code: fresh, role: 'tv' };
      sendTo(ws, { type: 'created', code: fresh, secret });
      broadcast(room);
      return;
    }

    if (m.type === 'join') {
      const room = rooms.get(clip(m.code, 4));
      if (!room) {
        sendTo(ws, { type: 'error', message: 'Phòng không tồn tại', fatal: true });
        return;
      }
      room.controllers.add(ws);
      ws.ctx = { code: room.code, role: 'controller' };
      sendTo(ws, { type: 'joined', code: room.code });
      sendTo(ws, snapshot(room));
      return;
    }

    const ctx = ws.ctx;
    if (!ctx) return;
    const room = rooms.get(ctx.code);
    if (!room) return;

    if (ctx.role === 'controller' || m.type === 'add') handleController(ws, room, m);
    else handleTv(room, m);
  });

  ws.on('close', () => {
    const ctx = ws.ctx;
    if (!ctx) return;
    const room = rooms.get(ctx.code);
    if (!room) return;

    if (ctx.role === 'controller') {
      room.controllers.delete(ws);
      return;
    }
    if (room.tv !== ws) return;
    room.tv = null;
    broadcast(room);
    clearTimeout(room.expire);
    room.expire = setTimeout(() => destroyRoom(room.code), GRACE_MS);
  });
});

const heartbeat = setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.isAlive === false) {
      ws.terminate();
      return;
    }
    ws.isAlive = false;
    ws.ping();
  });
}, 25000);

wss.on('close', () => clearInterval(heartbeat));

const withBudget = (promise, ms, fallback) => {
  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

const cache = new Map();
const embedCache = new Map();

const isEmbeddable = async videoId => {
  const hit = embedCache.get(videoId);
  if (hit && Date.now() - hit.at < EMBED_MS) return hit.ok;
  const url = 'https://www.youtube.com/oembed?format=json&url=' +
    encodeURIComponent('https://www.youtube.com/watch?v=' + videoId);
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(EMBED_TIMEOUT_MS) });
    embedCache.set(videoId, { at: Date.now(), ok: r.ok });
    return r.ok;
  } catch {
    return true;
  }
};

app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const mode = req.query.mode === 'music' ? 'music' : 'karaoke';
  if (!q) return res.json({ items: [] });

  const key = mode + ':' + q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return res.json({ items: hit.items });

  try {
    const r = await yts(mode === 'karaoke' ? q + ' karaoke' : q);
    const raw = r.videos.slice(0, SEARCH_RAW).map(v => ({
      videoId: v.videoId,
      title: v.title,
      thumb: v.thumbnail,
      channel: v.author?.name || '',
      duration: v.timestamp || ''
    }));

    const verdicts = await withBudget(
      Promise.all(raw.map(v => isEmbeddable(v.videoId))),
      EMBED_BUDGET_MS,
      raw.map(() => true)
    );

    const items = raw.filter((_, i) => verdicts[i]).slice(0, SEARCH_MAX);
    if (items.length) {
      if (cache.size >= 200) cache.delete(cache.keys().next().value);
      cache.set(key, { at: Date.now(), items });
    }
    res.json({ items });
  } catch (err) {
    console.error('Lỗi tìm kiếm:', err);
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/suggest', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ items: [] });
  try {
    const url = 'https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=vi&ie=utf-8&oe=utf-8&q=' + encodeURIComponent(q);
    const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
    const data = await r.json();
    res.json({ items: (data[1] || []).slice(0, 6) });
  } catch {
    res.json({ items: [] });
  }
});

app.get('/api/ping', (req, res) => {
  res.set('Access-Control-Allow-Origin', '*').json({ app: 'singbox' });
});

app.get('/api/qr', async (req, res) => {
  const code = String(req.query.code || '');
  if (!CODE_RE.test(code) || !rooms.has(code)) return res.status(404).end();
  const url = `${req.protocol}://${req.get('host')}/controller.html?code=${code}`;
  res.set('Cache-Control', 'no-store');
  res.type('png').send(await QRCode.toBuffer(url, { width: 400 }));
});

const lanIp = () => {
  const nets = Object.values(os.networkInterfaces()).flat();
  const candidates = nets.filter(i => i.family === 'IPv4' && !i.internal);
  const lan = candidates.find(i =>
    i.address.startsWith('192.168.') ||
    i.address.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(i.address)
  );
  return (lan || candidates[0])?.address || 'localhost';
};

server.listen(PORT, '0.0.0.0', () => {
  const base = process.env.RENDER_EXTERNAL_URL || `http://${lanIp()}:${PORT}`;
  console.log('SingBox đang chạy');
  console.log(`TV:         ${base}/tv.html`);
  console.log(`Điều khiển: ${base}/controller.html`);
});
