import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import * as image from '../functions/api/image.js';
import * as sessions from '../functions/api/sessions.js';

const PNG = 'data:image/png;base64,AAAA';
const TAP = { nx: 0.5, ny: 0.25, order: 1 };

// In-memory stand-in for Workers KV; pages are tiny so pagination is exercised.
class FakeKV {
  data = new Map();
  async put(key, value, { metadata = null } = {}) { this.data.set(key, { value, metadata }); }
  async delete(key) { this.data.delete(key); }
  async get(key, type) {
    const value = this.data.get(key)?.value ?? null;
    return value !== null && type === 'json' ? JSON.parse(value) : value;
  }
  async getWithMetadata(key, { type } = {}) {
    const { value = null, metadata = null } = this.data.get(key) ?? {};
    return { value: value !== null && type === 'stream' ? new Blob([value]).stream() : value, metadata };
  }
  async list({ prefix, cursor = 0 }) {
    const all = [...this.data.keys()].filter(k => k.startsWith(prefix)).sort();
    const end = cursor + 2;
    return { keys: all.slice(cursor, end).map(name => ({ name })), list_complete: end >= all.length, cursor: end };
  }
}

let kv;
beforeEach(() => { kv = new FakeKV(); });

async function call(handler, { query = '', body } = {}) {
  const pending = [];
  const request = new Request('http://test/' + query,
    body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
  const res = await handler({ env: { HEATMAP_KV: kv }, request, waitUntil: p => pending.push(p) });
  await Promise.all(pending);
  return { status: res.status, ...(await res.json()) };
}
const upload = async () => {
  const { id } = await call(image.onRequestPost, { body: { src: PNG } });
  await new Promise(r => setTimeout(r, 2)); // so the next id is later
  return id;
};
const submit = (imageId, clicks = [TAP]) => call(sessions.onRequestPost, { body: { imageId, clicks } });

test('rejects malformed submissions', async () => {
  const id = await upload();
  const bad = [
    undefined, [], [null], [{}], [{ ...TAP, nx: 99 }], [{ ...TAP, ny: -1 }], [{ ...TAP, nx: '0.5' }],
    [{ ...TAP, order: 2 }], [TAP, TAP], [1, 2, 3, 4].map(order => ({ ...TAP, order })),
  ];
  for (const clicks of bad) {
    const res = await call(sessions.onRequestPost, { body: { imageId: id, clicks } });
    assert.equal(res.status, 400, JSON.stringify(clicks));
  }
  assert.equal((await call(sessions.onRequestPost, { body: null })).status, 400);
  assert.equal((await submit(undefined)).status, 400);
  assert.equal((await submit('a:b')).status, 400);
  assert.equal((await call(sessions.onRequestGet)).sessions.length, 0);
});

test('returns every response, past one page of keys', async () => {
  const id = await upload();
  for (let i = 0; i < 5; i++) assert.equal((await submit(id)).status, 200);
  assert.equal((await call(sessions.onRequestGet, { query: '?image=' + id })).sessions.length, 5);
});

test('a rejected image leaves the current image and responses alone', async () => {
  const id = await upload();
  await submit(id);
  for (const src of [undefined, 'https://example.com/a.png', 'data:image/heic;base64,AAAA', 'data:text/html;base64,AAAA']) {
    assert.equal((await call(image.onRequestPost, { body: { src } })).status, 400);
  }
  const huge = 'data:image/png;base64,' + 'A'.repeat(25 * 1024 * 1024);
  assert.equal((await call(image.onRequestPost, { body: { src: huge } })).status, 413);
  assert.equal((await call(image.onRequestGet)).id, id);
  assert.equal((await call(sessions.onRequestGet)).sessions.length, 1);
});

test('responses stay with the image they were made on', async () => {
  const first = await upload();
  await submit(first);
  const second = await upload();
  assert.equal((await submit(first)).status, 409);
  assert.equal((await submit(second)).status, 200);
  assert.equal((await call(sessions.onRequestGet, { query: '?image=' + second })).sessions.length, 1);
  assert.equal((await call(sessions.onRequestGet, { query: '?image=' + first })).sessions.length, 0);
});

test('answering again replaces the same student’s answer', async () => {
  const id = await upload();
  const answer = (student, nx) => call(sessions.onRequestPost, { body: { imageId: id, student, clicks: [{ ...TAP, nx }] } });
  await answer('student-000000000001', 0.1);
  await answer('student-000000000002', 0.2);
  await answer('student-000000000001', 0.9);
  await answer('a:b', 0.5); // unusable ids still count as an answer
  const saved = (await call(sessions.onRequestGet)).sessions;
  assert.deepEqual(saved.map(s => s.clicks[0].nx).sort(), [0.2, 0.5, 0.9]);
  assert.ok(!JSON.stringify(saved).includes('student-0'), 'ids stay private');
});

test('leaves out the image when the caller already has it', async () => {
  assert.deepEqual(await call(image.onRequestGet), { status: 200, id: null, src: null });
  const id = await upload();
  assert.deepEqual(await call(image.onRequestGet, { query: '?id=' + id }), { status: 200, id, unchanged: true });
  assert.equal((await call(image.onRequestGet, { query: '?id=0' })).src, PNG);
});

test('images and responses saved before ids existed still work', async () => {
  await kv.put('image', PNG);
  await kv.put('session:abc-123', JSON.stringify({ name: 'Old', clicks: [TAP], ts: 1 }));
  await kv.put('session:abc-124', JSON.stringify({ clicks: [{ nx: null, ny: null, order: null }], ts: 2 }));
  const { id } = await call(image.onRequestGet);
  assert.equal((await submit(id)).status, 200);
  assert.equal((await call(sessions.onRequestGet, { query: '?image=' + id })).sessions.length, 2);
  assert.equal((await submit(await upload())).status, 200);
});
