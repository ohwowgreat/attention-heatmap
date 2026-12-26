import {
  deleteKeys, genId, getImageId, isImageId, isStudentId, isValidClicks, listSessionKeys,
  readJsonObject, sessionImageId, sessionKey,
} from '../../lib/store.js';

// Responses for ?image=, or for the current image when it is left out.
export async function onRequestGet({ env, request }) {
  const imageId = new URL(request.url).searchParams.get('image')
    ?? await getImageId(env.HEATMAP_KV);
  const names = (await listSessionKeys(env.HEATMAP_KV))
    .filter(name => sessionImageId(name) === imageId);
  const sessions = (
    await Promise.all(names.map(name => env.HEATMAP_KV.get(name, 'json')))
  ).filter(s => s && isValidClicks(s.clicks));
  sessions.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  return Response.json({ sessions });
}

export async function onRequestPost({ env, request }) {
  const body = await readJsonObject(request);
  if (!body) return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  const { name, clicks, reason, imageId, student } = body;
  if (!isValidClicks(clicks)) {
    return Response.json({ error: '1 to 3 valid clicks required' }, { status: 400 });
  }
  if (!isImageId(imageId)) {
    return Response.json({ error: 'Missing imageId' }, { status: 400 });
  }
  // Only a newer image makes the response stale: KV can briefly return an older one.
  const currentId = await getImageId(env.HEATMAP_KV);
  if (currentId && currentId > imageId) {
    return Response.json({ error: 'The image has changed' }, { status: 409 });
  }

  const session = {
    name: name ? String(name).slice(0, 80) : null,
    clicks: clicks.map(({ nx, ny, order }) => ({ nx, ny, order })),
    reason: reason ? String(reason).slice(0, 500) : null,
    ts: Date.now(),
  };
  await env.HEATMAP_KV.put(sessionKey(imageId, isStudentId(student) ? student : genId()), JSON.stringify(session));
  return Response.json({ ok: true });
}

export async function onRequestDelete({ env }) {
  await deleteKeys(env.HEATMAP_KV, await listSessionKeys(env.HEATMAP_KV));
  return Response.json({ ok: true });
}
