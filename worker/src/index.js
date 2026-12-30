export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "NEURO DROP signaling" });
    }
    const match = url.pathname.match(/^\/room\/([a-z0-9-]{1,32})$/i);
    if (!match) return new Response("Not found", { status: 404 });
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("WebSocket upgrade required", { status: 426 });
    }
    const room = match[1].toLowerCase();
    const id = env.ROOMS.idFromName(room);
    return env.ROOMS.get(id).fetch(request);
  }
};

export class Room {
  constructor(ctx) {
    this.ctx = ctx;
    this.sessions = new Map();
  }

  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id: crypto.randomUUID(), name: "Perangkat" });
    server.send(JSON.stringify({ type: "welcome" }));
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, raw) {
    let message;
    try {
      if (typeof raw !== "string" || raw.length > 160_000) return;
      message = JSON.parse(raw);
    } catch {
      return;
    }

    const attachment = ws.deserializeAttachment() || {};
    if (message.type === "join") {
      const id = String(message.id || attachment.id).slice(0, 80);
      const name = String(message.name || "Perangkat").slice(0, 24);
      ws.serializeAttachment({ id, name });
      this.sessions.set(id, ws);
      this.broadcast({ type: "peer-joined", peer: { id, name } }, ws);
      const peers = [];
      for (const [peerId, socket] of this.sessions) {
        if (peerId === id || socket.readyState !== WebSocket.OPEN) continue;
        const data = socket.deserializeAttachment() || {};
        peers.push({ id: peerId, name: data.name || "Perangkat" });
      }
      ws.send(JSON.stringify({ type: "peers", peers }));
      return;
    }

    if (message.type === "signal") {
      const target = this.sessions.get(String(message.to || ""));
      if (!target || target.readyState !== WebSocket.OPEN) return;
      target.send(JSON.stringify({
        type: "signal",
        from: attachment.id,
        data: message.data
      }));
    }
  }

  webSocketClose(ws) {
    this.remove(ws);
  }

  webSocketError(ws) {
    this.remove(ws);
  }

  remove(ws) {
    const data = ws.deserializeAttachment() || {};
    if (data.id && this.sessions.get(data.id) === ws) {
      this.sessions.delete(data.id);
      this.broadcast({ type: "peer-left", id: data.id });
    }
  }

  broadcast(message, except) {
    const payload = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket !== except && socket.readyState === WebSocket.OPEN) {
        try { socket.send(payload); } catch {}
      }
    }
  }
}
