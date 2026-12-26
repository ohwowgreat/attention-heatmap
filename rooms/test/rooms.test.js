import { env, exports } from 'cloudflare:workers';
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { expect, test } from 'vitest';
import { EXPIRY_MS } from '../src/room.js';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const TAP = { nx: 0.5, ny: 0.25, order: 1 };
const STUDENT = 'student-000000000001';
const OTHER = 'student-000000000002';

let network = 0; // a new address each time, so the creation limit only applies where it is tested
const call = (path, options = {}) => exports.default.fetch('https://test' + path, { redirect: 'manual', ...options });
const createRoom = async (ip = `10.0.0.${network++}`) => {
  const res = await call('/api/rooms', { method: 'POST', headers: { 'CF-Connecting-IP': ip } });
  return { status: res.status, ...(await res.json()) };
};
const auth = key => ({ Authorization: 'Bearer ' + key });
const upload = async ({ code, key }, body = JPEG) => call(`/api/rooms/${code}/image`, { method: 'PUT', headers: auth(key), body });
const answer = (code, body) => call(`/api/rooms/${code}/answer`, {
  method: 'PUT', body: JSON.stringify({ student: STUDENT, clicks: [TAP], ...body }),
});
const teacherState = async ({ code, key }) => (await call(`/api/rooms/${code}`, { headers: auth(key) })).json();
const stub = code => env.ROOMS.getByName(code);

async function roomWithImage() {
  const room = await createRoom();
  const { round, imageId } = await (await upload(room)).json();
  return { ...room, round, imageId };
}

async function connect(code, key) {
  const res = await call(`/api/rooms/${code}/live`, { headers: { Upgrade: 'websocket' } });
  const ws = res.webSocket;
  const queue = [], waiting = [];
  ws.addEventListener('message', ({ data }) => (waiting.length ? waiting.shift()(JSON.parse(data)) : queue.push(JSON.parse(data))));
  ws.accept();
  ws.send(JSON.stringify({ type: 'hello', key }));
  return { ws, queue, next: () => (queue.length ? Promise.resolve(queue.shift()) : new Promise(r => waiting.push(r))) };
}

test('creates rooms with readable codes and separate keys', async () => {
  const a = await createRoom(), b = await createRoom();
  expect(a.status).toBe(201);
  expect(a.code).toMatch(/^[2-9BCDFGHJKMNPQRSTVWXYZ]{5}$/);
  expect(a.key).toMatch(/^[0-9a-f]{48}$/);
  expect(a.code).not.toBe(b.code);
  expect(a.key).not.toBe(b.key);
  expect(await stub(a.code).create('someone-elses-hash')).toBe(false); // a code in use can't be taken over
  expect((await teacherState(a)).round).toBe(1);
});

test('limits how fast one network creates rooms', async () => {
  const statuses = [];
  for (let i = 0; i < 14; i++) statuses.push((await createRoom('192.0.2.1')).status);
  expect(statuses[0]).toBe(201);
  expect(statuses).toContain(429);
});

test('unknown rooms are not found, and asking stores nothing', async () => {
  for (const code of ['ZZZZZ', 'zzzzz', 'toolong', '%2e%2e']) expect((await call('/api/rooms/' + code)).status).toBe(404);
  expect((await answer('ZZZZZ', { round: 1 })).status).toBe(404);
  await runInDurableObject(stub('ZZZZZ'), async (_, ctx) => {
    expect(ctx.storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'responses'").toArray()).toEqual([]);
    expect(await ctx.storage.getAlarm()).toBe(null);
  });
});

test('only the teacher key can manage a room or read responses', async () => {
  const room = await roomWithImage(), stranger = await createRoom();
  await answer(room.code, { round: room.round, name: 'Ana', reason: 'secret' });

  for (const headers of [{}, auth('wrong'), auth(''), auth(stranger.key)]) {
    expect((await call(`/api/rooms/${room.code}/image`, { method: 'PUT', headers, body: JPEG })).status).toBe(403);
    expect((await call(`/api/rooms/${room.code}/responses`, { method: 'DELETE', headers })).status).toBe(403);
    expect((await call(`/api/rooms/${room.code}`, { method: 'DELETE', headers })).status).toBe(403);
  }
  expect((await call(`/api/rooms/${room.code}`, { headers: auth(stranger.key) })).status).toBe(403);

  const publicState = await (await call('/api/rooms/' + room.code)).json();
  expect(publicState).toEqual({ type: 'state', round: room.round, imageId: room.imageId });
  expect((await teacherState(room)).responses).toMatchObject([{ name: 'Ana', reason: 'secret', clicks: [TAP] }]);
});

test('teachers never receive the student ids that allow editing', async () => {
  const room = await roomWithImage();
  await answer(room.code, { round: room.round });
  expect(JSON.stringify(await teacherState(room))).not.toContain(STUDENT);
});

test('rooms are separate', async () => {
  const a = await roomWithImage(), b = await roomWithImage();
  await answer(a.code, { round: a.round });
  expect((await teacherState(a)).responses).toHaveLength(1);
  expect((await teacherState(b)).responses).toHaveLength(0);
  await call('/api/rooms/' + b.code, { method: 'DELETE', headers: auth(b.key) });
  expect((await teacherState(a)).responses).toHaveLength(1);
  expect((await call(`/api/rooms/${a.code}/image/${b.imageId}`)).status).toBe(404);
});

test('stores only JPEGs of a sensible size', async () => {
  const room = await createRoom();
  expect((await upload(room, '<svg onload="alert(1)">')).status).toBe(400);
  expect((await upload(room, new Uint8Array(4 * 1024 * 1024 + 1).fill(0xff))).status).toBe(413);
  expect((await teacherState(room)).imageId).toBe(null);

  const big = new Uint8Array(4 * 1024 * 1024);
  big.set(JPEG);
  const { imageId } = await (await upload(room, big)).json();
  const res = await call(`/api/rooms/${room.code}/image/${imageId}`);
  expect(res.headers.get('Content-Type')).toBe('image/jpeg');
  expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect((await res.arrayBuffer()).byteLength).toBe(big.length);
});

test('rejects malformed answers', async () => {
  const { code, round } = await roomWithImage();
  const badClicks = [
    undefined, [], [null], [{}], [{ ...TAP, nx: 99 }], [{ ...TAP, ny: -1 }], [{ ...TAP, nx: '0.5' }],
    [{ ...TAP, order: 2 }], [TAP, TAP], [1, 2, 3, 4].map(order => ({ ...TAP, order })),
  ];
  for (const clicks of badClicks) expect((await answer(code, { round, clicks })).status, JSON.stringify(clicks)).toBe(400);
  for (const student of [undefined, '', 'short', 'x'.repeat(65)]) expect((await answer(code, { round, student })).status).toBe(400);
  expect((await call(`/api/rooms/${code}/answer`, { method: 'PUT', body: 'null' })).status).toBe(400);
  expect((await call(`/api/rooms/${code}/answer`, { method: 'PUT', body: 'x'.repeat(20000) })).status).toBe(413);
});

test('answering again replaces the same student’s answer', async () => {
  const room = await roomWithImage(), { code, round } = room;
  await answer(code, { round, name: 'First' });
  await answer(code, { round, name: 'Second' });
  await answer(code, { round, name: 'Other', student: OTHER });
  expect((await teacherState(room)).responses.map(r => r.name)).toEqual(['Second', 'Other']);
});

test('an answer cannot land on a different image or a cleared round', async () => {
  const room = await createRoom();
  expect((await answer(room.code, { round: 1 })).status).toBe(409); // no image yet
  const first = await (await upload(room)).json();
  await answer(room.code, { round: first.round });
  const second = await (await upload(room)).json();
  expect((await teacherState(room)).responses).toHaveLength(0);
  expect((await answer(room.code, { round: first.round })).status).toBe(409);
  expect((await answer(room.code, { round: second.round })).status).toBe(200);
  expect((await call(`/api/rooms/${room.code}/image/${first.imageId}`)).status).toBe(404);

  const reset = await (await call(`/api/rooms/${room.code}/responses`, { method: 'DELETE', headers: auth(room.key) })).json();
  expect(reset.imageId).toBe(second.imageId);
  expect((await answer(room.code, { round: second.round })).status).toBe(409);
  expect((await answer(room.code, { round: reset.round })).status).toBe(200);
});

test('live updates reach the right people, also after the room sleeps', async () => {
  const room = await roomWithImage(), { code, key, round } = room;
  const teacher = await connect(code, key), student = await connect(code);
  expect(await teacher.next()).toMatchObject({ type: 'state', responses: [] });
  expect(await student.next()).toEqual({ type: 'state', round, imageId: room.imageId });

  await evictDurableObject(stub(code));
  await answer(code, { round, name: 'Ana' });
  expect(await teacher.next()).toMatchObject({ type: 'response', round, response: { name: 'Ana', clicks: [TAP] } });

  await upload(room);
  expect(await teacher.next()).toMatchObject({ type: 'state', round: round + 1 });
  // The student's next message is the new image: the answer above was not sent to them
  expect(await student.next()).toMatchObject({ type: 'state', round: round + 1 });

  await call('/api/rooms/' + code, { method: 'DELETE', headers: auth(key) });
  expect(await student.next()).toEqual({ type: 'closed' });
});

test('a wrong key gets no live data', async () => {
  const room = await roomWithImage();
  const intruder = await connect(room.code, 'wrong');
  expect(await intruder.next()).toEqual({ type: 'denied' });
  await answer(room.code, { round: room.round });
  expect(intruder.queue).toEqual([]);
});

test('unused rooms expire completely, and activity postpones it', async () => {
  const room = await roomWithImage(), { code, key, round } = room;
  await answer(code, { round });
  await runInDurableObject(stub(code), async (_, ctx) => {
    await ctx.storage.setAlarm(Date.now() + EXPIRY_MS / 2);
  });
  await teacherState(room);
  await runInDurableObject(stub(code), async (_, ctx) => {
    expect(await ctx.storage.getAlarm()).toBeGreaterThan(Date.now() + EXPIRY_MS - 60_000);
  });

  expect(await runDurableObjectAlarm(stub(code))).toBe(true);
  expect((await call('/api/rooms/' + code, { headers: auth(key) })).status).toBe(404);
  await runInDurableObject(stub(code), async (_, ctx) => {
    expect(ctx.storage.kv.get('image')).toBe(undefined);
    expect(await ctx.storage.getAlarm()).toBe(null);
  });
  expect(await stub(code).create('new-hash')).toBe(true); // the code can be used again
});

test('serves room pages and tidies up typed links', async () => {
  const { code } = await createRoom();
  for (const [path, title] of [['/', 'Join your class'], [`/r/${code}`, 'student.js'], [`/teach/${code}`, 'teacher.js']]) {
    const res = await call(path);
    expect(res.status, path).toBe(200);
    expect(await res.text()).toContain(title);
    expect(res.headers.get('Content-Security-Policy'), path).toContain("default-src 'self'");
  }
  expect((await call('/r/' + code.toLowerCase())).headers.get('Location')).toBe(`https://test/r/${code}`);
  expect((await call('/r/nope')).headers.get('Location')).toBe('https://test/?unknown');
});
