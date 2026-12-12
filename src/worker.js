// GRIDRACER on Cloudflare: serves the game, and runs one small "room" per online channel.
//
// The game's online play only needs one thing from a server: everyone in a room can set their own
// state ("presence"), and everyone sees everyone's latest state. The host phone runs the race and
// publishes it as its presence; other phones publish their picks. This Worker relays that, nothing more.
//
//   GET /ws?ch=<channel>&id=<player id>   -> WebSocket into the Durable Object for that channel
//   anything else                          -> the static game files in ./public

const MAX_MSG = 256 * 1024; // one player's state never needs more than this
const MAX_PEERS = 64;       // per channel; the lobby is the busiest one

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected a WebSocket upgrade', { status: 426 });
      }
      const ch = (url.searchParams.get('ch') || 'lobby').slice(0, 80);
      const stub = env.ROOMS.get(env.ROOMS.idFromName(ch));
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};

// One Durable Object per channel name (the lobby, and one per race: "lobby/rt-<code>").
// Uses the WebSocket Hibernation API, so an idle room costs nothing while phones stay connected.
export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    // keep-alive pings are answered without waking the room up
    if (typeof WebSocketRequestResponsePair !== 'undefined') {
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const peer = (url.searchParams.get('id') || crypto.randomUUID()).replace(/[^\w-]/g, '').slice(0, 40) || crypto.randomUUID();

    // the same player reconnecting replaces their old connection
    for (const old of this.ctx.getWebSockets(peer)) {
      try { old.close(1000, 'replaced'); } catch (e) {}
    }
    if (this.ctx.getWebSockets().length >= MAX_PEERS) {
      return new Response('Room is full', { status: 503 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [peer]);
    server.serializeAttachment({ peer, d: null });
    this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    if (typeof message !== 'string' || message.length > MAX_MSG) return;
    let m;
    try { m = JSON.parse(message); } catch (e) { return; }
    if (!m || m.t !== 'p') return;
    const a = ws.deserializeAttachment() || {};
    a.d = m.d === undefined ? null : m.d;
    ws.serializeAttachment(a);
    this.broadcast();
  }

  webSocketClose(ws) {
    try { ws.close(1000, 'bye'); } catch (e) {}
    this.broadcast(ws);
  }

  webSocketError(ws) {
    this.broadcast(ws);
  }

  // send everyone the full list of who is here and what they last said
  broadcast(gone) {
    const socks = this.ctx.getWebSockets().filter(w => w !== gone);
    const list = [];
    for (const w of socks) {
      const a = w.deserializeAttachment();
      if (a && a.peer) list.push({ peer: a.peer, d: a.d });
    }
    for (const w of socks) {
      const a = w.deserializeAttachment() || {};
      try { w.send(JSON.stringify({ t: 'peers', you: a.peer, list })); } catch (e) {}
    }
  }
}
