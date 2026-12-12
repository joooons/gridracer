// Local stand-in for Cloudflare, for testing only: serves ./public and runs the real Room class from
// src/worker.js behind a minimal WebSocket server, so two browser windows can play online against it.
// Run:  node test/local-server.mjs   then open http://localhost:8787
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +(process.env.PORT || 8787);

// --- the bits of the Workers runtime the Room class touches ---
class FakeResponse { constructor(body, init = {}) { this.body = body; this.status = init.status || 200; this.webSocket = init.webSocket; } }
globalThis.WebSocketPair = function () { const server = new ServerSocket(); return { 0: {}, 1: server }; };
const RealResponse = globalThis.Response;

class ServerSocket {
  constructor() { this.readyState = 0; this.att = null; this.tcp = null; }
  serializeAttachment(v) { this.att = JSON.parse(JSON.stringify(v)); }
  deserializeAttachment() { return this.att; }
  send(text) { if (this.readyState === 1 && this.tcp) writeFrame(this.tcp, 0x1, Buffer.from(String(text))); }
  close(code = 1000) { if (this.readyState === 1 && this.tcp) { const b = Buffer.alloc(2); b.writeUInt16BE(code); writeFrame(this.tcp, 0x8, b); this.tcp.end(); } this.readyState = 3; }
}

const { Room } = await import(path.join(ROOT, 'src/worker.js'));
const rooms = new Map(); // channel -> { room, socks:Set, tags:Map }
function getRoom(ch) {
  if (!rooms.has(ch)) {
    const socks = new Set(), tags = new Map();
    const ctx = {
      acceptWebSocket(ws, t = []) { socks.add(ws); tags.set(ws, t); },
      getWebSockets(tag) { return [...socks].filter(w => w.readyState !== 3 && (!tag || (tags.get(w) || []).includes(tag))); },
      setWebSocketAutoResponse() {},
    };
    const room = new Room(ctx, {});
    rooms.set(ch, { room, socks, ctx });
  }
  return rooms.get(ch);
}

// --- minimal RFC 6455 framing ---
function writeFrame(sock, op, payload) {
  const n = payload.length; let head;
  if (n < 126) { head = Buffer.from([0x80 | op, n]); }
  else if (n < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | op; head[1] = 126; head.writeUInt16BE(n, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
  try { sock.write(Buffer.concat([head, payload])); } catch (e) {}
}
function reader(onFrame) {
  let buf = Buffer.alloc(0), frag = [];
  return chunk => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80; let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const mOff = off; if (masked) off += 4;
      if (buf.length < off + len) return;
      let data = buf.subarray(off, off + len);
      if (masked) { const m = buf.subarray(mOff, mOff + 4); data = Buffer.from(data.map((b, i) => b ^ m[i % 4])); }
      buf = buf.subarray(off + len);
      if (op === 0x0) { frag.push(data); if (fin) { onFrame(0x1, Buffer.concat(frag)); frag = []; } continue; }
      if (!fin && op === 0x1) { frag = [data]; continue; }
      onFrame(op, data);
    }
  };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const f = path.join(ROOT, 'public', path.normalize(p));
  if (!f.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

server.on('upgrade', async (req, sock) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/ws') { sock.destroy(); return; }
  const ch = (url.searchParams.get('ch') || 'lobby').slice(0, 80);
  const R = getRoom(ch);
  globalThis.Response = FakeResponse;
  let resp;
  try { resp = await R.room.fetch({ url: 'http://localhost' + req.url, headers: new Map(Object.entries(req.headers)) }); }
  finally { globalThis.Response = RealResponse; }
  if (!resp || resp.status !== 101) { sock.end(`HTTP/1.1 ${resp ? resp.status : 500} Error\r\n\r\n`); return; }
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  // the room already registered its server socket; wire it to this TCP connection
  const ws = [...R.socks].find(w => w.tcp === null && w.readyState === 0);
  ws.tcp = sock; ws.readyState = 1;
  R.room.broadcast(); // the room's first broadcast happened before this socket was live
  sock.on('data', reader((op, data) => {
    if (op === 0x1) { const t = data.toString(); if (t === 'ping') { writeFrame(sock, 0x1, Buffer.from('pong')); return; } R.room.webSocketMessage(ws, t); }
    else if (op === 0x8) { ws.readyState = 3; R.socks.delete(ws); R.room.webSocketClose(ws, 1000, '', true); try { sock.end(); } catch (e) {} }
    else if (op === 0x9) writeFrame(sock, 0xA, data);
  }));
  const gone = () => { if (ws.readyState !== 3) { ws.readyState = 3; R.socks.delete(ws); R.room.webSocketClose(ws, 1006, '', false); } };
  sock.on('close', gone); sock.on('error', gone);
});

server.listen(PORT, () => console.log(`GRIDRACER test server: http://localhost:${PORT}`));
