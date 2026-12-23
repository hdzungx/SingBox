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

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

let queue = [];
let current = null;
let playing = false;

const localIp = () => {
  const nets = Object.values(os.networkInterfaces()).flat();
  const candidates = nets.filter(i => i.family === 'IPv4' && !i.internal);
  const lan = candidates.find(i =>
    i.address.startsWith('192.168.') ||
    i.address.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(i.address)
  );
  return (lan || candidates[0])?.address || 'localhost';
};

const sendAll = obj => {
  const msg = JSON.stringify(obj);
  wss.clients.forEach(c => { if (c.readyState === 1) c.send(msg); });
};

const broadcast = () => sendAll({ type: 'state', queue, current, playing });

function advance() {
  current = queue.shift() || null;
  playing = false;
  broadcast();
}

wss.on('connection', ws => {
  ws.on('error', console.error);
  ws.send(JSON.stringify({ type: 'state', queue, current, playing }));

  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m) return;

    switch (m.type) {
      case 'add': {
        const s = m.song;
        if (!s || !s.videoId) break;
        if (queue.length >= MAX_QUEUE) {
          ws.send(JSON.stringify({ type: 'error', message: 'Hàng chờ đã đầy' }));
          break;
        }
        if ([current, ...queue].some(x => x && x.videoId === s.videoId)) break;
        queue.push({
          id: crypto.randomUUID(),
          videoId: s.videoId,
          title: s.title,
          thumb: s.thumb,
          channel: s.channel,
          duration: s.duration || '',
          mode: s.mode === 'music' ? 'music' : 'karaoke'
        });
        if (!current) advance(); else broadcast();
        break;
      }
      case 'promote': {
        const i = queue.findIndex(s => s.id === m.id);
        if (i <= 0) break;
        const [song] = queue.splice(i, 1);
        queue.unshift(song);
        broadcast();
        break;
      }
      case 'remove':
        queue = queue.filter(s => s.id !== m.id);
        broadcast();
        break;
      case 'reorder': {
        const i = queue.findIndex(s => s.id === m.id);
        if (i < 0) break;
        const [song] = queue.splice(i, 1);
        const j = queue.findIndex(s => s.id === m.beforeId);
        queue.splice(j < 0 ? queue.length : j, 0, song);
        broadcast();
        break;
      }
      case 'skip':
        if (current && current.id === m.id) advance();
        break;
      case 'ended':
        if (current && current.id === m.id) advance();
        break;
      case 'playstate':
        playing = Boolean(m.value);
        broadcast();
        break;
      case 'control':
        sendAll({ type: 'control', action: m.action });
        break;
    }
  });
});

const cache = new Map();
const CACHE_MS = 6 * 60 * 60 * 1000;

app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const mode = req.query.mode === 'music' ? 'music' : 'karaoke';
  if (!q) return res.json({ items: [] });

  const key = mode + ':' + q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return res.json({ items: hit.items });

  try {
    const r = await yts(mode === 'karaoke' ? q + ' karaoke' : q);
    const items = r.videos.slice(0, 15).map(v => ({
      videoId: v.videoId,
      title: v.title,
      thumb: v.thumbnail,
      channel: v.author?.name || '',
      duration: v.timestamp || ''
    }));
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
  const hostHeader = req.headers.host || '';
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(hostHeader);
  const port = hostHeader.includes(':') ? hostHeader.split(':')[1] : PORT;
  const host = isLocal ? `${localIp()}:${port}` : hostHeader;
  const url = `http://${host}/controller.html`;
  res.set('Cache-Control', 'no-store');
  res.type('png').send(await QRCode.toBuffer(url, { width: 400 }));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Điều khiển: http://${localIp()}:${PORT}/controller.html`);
  console.log(`TV:         http://${localIp()}:${PORT}/tv.html`);
});