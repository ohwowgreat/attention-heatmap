import { DurableObject } from 'cloudflare:workers';
import { error, isValidClicks, readBody, sha256 } from './util.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const EXPIRY_MS = 7 * DAY_MS;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_ANSWER_BYTES = 16 * 1024;
const MAX_RESPONSES = 500;
const MAX_CONNECTIONS = 1000;

// One classroom. Everything about it lives here and is deleted together.
//
// `round` goes up whenever responses are cleared (new image or reset). Students send the round
// they answered, so an answer can never land on the wrong image.
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Answers keep-alive pings without waking the room
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // Null when the room was never created or has been deleted. Nothing is stored until create(),
  // so guessing codes leaves no trace.
  get room() {
    return this.ctx.storage.kv.get('room') ?? null;
  }

  async create(keyHash) {
    if (this.room) return false;
    this.ctx.storage.sql.exec(`CREATE TABLE responses (
      id INTEGER PRIMARY KEY,
      student TEXT NOT NULL UNIQUE,
      name TEXT, reason TEXT, clicks TEXT NOT NULL, ts INTEGER NOT NULL)`);
    this.ctx.storage.kv.put('room', { keyHash, round: 1, imageId: null });
    await this.touch();
    return true;
  }

  async fetch(request) {
    if (!this.room) return error(404, 'No such room');
    const [, , , , resource = '', id] = new URL(request.url).pathname.split('/');

    if (request.method === 'GET') {
      if (resource === '') return this.getState(request);
      if (resource === 'live') return this.openLive(request);
      if (resource === 'image') return this.getImage(id);
    }
    if (request.method === 'PUT' && resource === 'answer') return this.putAnswer(request);

    // Everything below is for the teacher
    if (!await this.isTeacher(bearer(request))) return error(403, 'Teacher key required');
    if (!this.room) return error(404, 'No such room'); // deleted while the key was checked
    if (request.method === 'PUT' && resource === 'image') return this.putImage(request);
    if (request.method === 'DELETE' && resource === 'responses') return this.reset();
    if (request.method === 'DELETE' && resource === '') return this.remove();
    return error(404, 'Not found');
  }

  async isTeacher(key) {
    return typeof key === 'string' && await sha256(key) === this.room?.keyHash;
  }

  // ── State ──

  state(teacher) {
    const { round, imageId } = this.room;
    const state = { type: 'state', round, imageId };
    if (teacher) {
      state.responses = this.ctx.storage.sql
        .exec('SELECT id, name, reason, clicks, ts FROM responses ORDER BY id').toArray().map(toResponse);
    }
    return state;
  }

  async getState(request) {
    const key = bearer(request);
    if (key === null) return Response.json(this.state(false));
    if (!await this.isTeacher(key)) return error(403, 'Teacher key required');
    if (!this.room) return error(404, 'No such room');
    const state = this.state(true);
    await this.touch();
    return Response.json(state);
  }

  // ── Image ──

  getImage(id) {
    if (!id || id !== this.room.imageId) return error(404, 'No such image');
    return new Response(this.ctx.storage.kv.get('image'), {
      headers: {
        'Content-Type': 'image/jpeg',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, max-age=86400, immutable', // a new image gets a new id
      },
    });
  }

  // The teacher page converts every image to JPEG first, so nothing else is accepted.
  async putImage(request) {
    const bytes = await readBody(request, MAX_IMAGE_BYTES);
    if (!bytes) return error(413, 'Image is too large');
    if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return error(400, 'Image must be a JPEG');
    if (!this.room) return error(404, 'No such room');
    this.ctx.storage.kv.put('image', bytes);
    this.nextRound({ imageId: crypto.randomUUID() });
    const state = this.state(false);
    await this.touch();
    return Response.json(state);
  }

  // ── Responses ──

  async putAnswer(request) {
    const bytes = await readBody(request, MAX_ANSWER_BYTES);
    if (!bytes) return error(413, 'Answer is too large');
    let body;
    try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { return error(400, 'Invalid JSON'); }

    const { round, student, name, reason, clicks } = body ?? {};
    if (typeof student !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(student)) return error(400, 'Missing student id');
    if (!isValidClicks(clicks)) return error(400, '1 to 3 valid clicks required');

    // No waiting between here and the write, so the round can't change in between
    if (!this.room) return error(404, 'No such room');
    if (round !== this.room.round || !this.room.imageId) return error(409, 'The image has changed');
    const { sql } = this.ctx.storage;
    const known = sql.exec('SELECT 1 FROM responses WHERE student = ?', student).toArray().length > 0;
    if (!known && sql.exec('SELECT COUNT(*) AS n FROM responses').one().n >= MAX_RESPONSES) {
      return error(429, 'This room is full');
    }
    // Answering again replaces the student's earlier answer
    const row = sql.exec(`INSERT INTO responses (student, name, reason, clicks, ts) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (student) DO UPDATE SET
        name = excluded.name, reason = excluded.reason, clicks = excluded.clicks, ts = excluded.ts
      RETURNING id, name, reason, clicks, ts`,
      student,
      name ? String(name).slice(0, 80) : null,
      reason ? String(reason).slice(0, 500) : null,
      JSON.stringify(clicks.map(({ nx, ny, order }) => ({ nx, ny, order }))),
      Date.now(),
    ).one();
    this.broadcast({ type: 'response', round, response: toResponse(row) }, { teachersOnly: true });
    await this.touch();
    return Response.json({ ok: true });
  }

  nextRound(changes = {}) {
    const { room } = this;
    this.ctx.storage.sql.exec('DELETE FROM responses');
    this.ctx.storage.kv.put('room', { ...room, ...changes, round: room.round + 1 });
    this.broadcast(this.state(false));
  }

  async reset() {
    this.nextRound();
    const state = this.state(false);
    await this.touch();
    return Response.json(state);
  }

  // ── Deletion ──

  // Restarts the expiry countdown. Once an hour is enough, and saves writes.
  async touch() {
    const expiry = Date.now() + EXPIRY_MS;
    const current = await this.ctx.storage.getAlarm();
    if (!this.room) return; // deleted meanwhile
    if (current === null || expiry - current > 60 * 60 * 1000) await this.ctx.storage.setAlarm(expiry);
  }

  async alarm() {
    await this.remove();
  }

  async remove() {
    this.broadcast({ type: 'closed' });
    for (const ws of this.ctx.getWebSockets()) ws.close(4004, 'Room closed');
    await this.ctx.storage.deleteAll(); // also clears the alarm
    return Response.json({ ok: true });
  }

  // ── Live connections ──

  openLive(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return error(426, 'Expected a WebSocket');
    if (this.ctx.getWebSockets().length >= MAX_CONNECTIONS) return error(503, 'This room is full');
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  // The only message a page sends is hello, with the key if it is the teacher's
  async webSocketMessage(ws, message) {
    let hello;
    try { hello = JSON.parse(message); } catch { return; }
    if (hello?.type !== 'hello' || !this.room) return;
    const teacher = hello.key !== undefined;
    if (teacher && !await this.isTeacher(hello.key)) {
      ws.send(JSON.stringify({ type: 'denied' }));
      ws.close(4003, 'Teacher key required');
      return;
    }
    if (!this.room) return;
    ws.serializeAttachment({ teacher });
    ws.send(JSON.stringify(this.state(teacher)));
    if (teacher) await this.touch();
  }

  broadcast(message, { teachersOnly = false } = {}) {
    const text = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = ws.deserializeAttachment();
      if (!attachment || (teachersOnly && !attachment.teacher)) continue;
      try { ws.send(text); } catch { /* already closing */ }
    }
  }
}

function bearer(request) {
  const header = request.headers.get('Authorization');
  return header === null ? null : header.replace(/^Bearer /, '');
}

function toResponse({ clicks, ...row }) {
  return { ...row, clicks: JSON.parse(clicks) };
}
