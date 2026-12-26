import {
  MAX_IMAGE_CHARS, deleteKeys, genId, getImageId, isSupportedImage,
  listSessionKeys, readJsonObject, sessionImageId,
} from '../../lib/store.js';

// ?id= is the image the caller already has; if it is still current, src is left out.
export async function onRequestGet({ env, request }) {
  const id = await getImageId(env.HEATMAP_KV);
  if (!id) return Response.json({ id: null, src: null });
  if (new URL(request.url).searchParams.get('id') === id) {
    return Response.json({ id, unchanged: true });
  }
  const { value, metadata } = await env.HEATMAP_KV.getWithMetadata('image');
  return Response.json({ id: metadata?.id ?? id, src: value });
}

export async function onRequestPost({ env, request, waitUntil }) {
  const body = await readJsonObject(request);
  if (!body) return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  const { src } = body;
  if (!isSupportedImage(src)) {
    return Response.json({ error: 'Image must be a PNG, JPG, GIF, WebP or SVG' }, { status: 400 });
  }
  if (src.length > MAX_IMAGE_CHARS) {
    return Response.json({ error: 'Image is too large' }, { status: 413 });
  }

  const id = genId();
  await env.HEATMAP_KV.put('image', src, { metadata: { id } });
  // Responses belong to an image, so the old ones are already out of view. This only tidies up.
  waitUntil(
    listSessionKeys(env.HEATMAP_KV).then(names =>
      deleteKeys(env.HEATMAP_KV, names.filter(name => sessionImageId(name) !== id)))
  );
  return Response.json({ ok: true, id });
}

export async function onRequestDelete({ env }) {
  await env.HEATMAP_KV.delete('image');
  await deleteKeys(env.HEATMAP_KV, await listSessionKeys(env.HEATMAP_KV));
  return Response.json({ ok: true });
}
