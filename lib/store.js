// Shared helpers for the API functions.

// Images uploaded before ids existed have no metadata. '0' sorts before any real id.
const LEGACY_IMAGE_ID = '0';

// KV rejects values over 25 MiB.
export const MAX_IMAGE_CHARS = 25 * 1024 * 1024;

// Formats every student's browser can display (HEIC, for example, is not one).
const IMAGE_PATTERN = /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/;

// Ids start with the time, so a later id sorts after an earlier one.
export function genId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function isImageId(id) {
  return typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id);
}

export function isSupportedImage(src) {
  return typeof src === 'string' && IMAGE_PATTERN.test(src);
}

// 1–3 taps, in order, each inside the image.
export function isValidClicks(clicks) {
  const inRange = n => typeof n === 'number' && n >= 0 && n <= 1;
  return Array.isArray(clicks) && clicks.length >= 1 && clicks.length <= 3 &&
    clicks.every((c, i) => c && inRange(c.nx) && inRange(c.ny) && c.order === i + 1);
}

export async function readJsonObject(request) {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? body : null;
  } catch {
    return null;
  }
}

// Current image id, or null when there is no image. Doesn't read the image itself.
export async function getImageId(kv) {
  const { value, metadata } = await kv.getWithMetadata('image', { type: 'stream' });
  if (!value) return null;
  await value.cancel();
  return metadata?.id ?? LEGACY_IMAGE_ID;
}

// Marks one student's browser, so answering again replaces the earlier answer.
export function isStudentId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9-]{16,64}$/.test(id);
}

// Keys are session:{imageId}:{student}; older ones are session:{id}.
export function sessionKey(imageId, student) {
  return `session:${imageId}:${student}`;
}

export function sessionImageId(key) {
  const parts = key.split(':');
  return parts.length === 3 ? parts[1] : LEGACY_IMAGE_ID;
}

export async function listSessionKeys(kv) {
  const names = [];
  let cursor;
  do {
    const page = await kv.list({ prefix: 'session:', cursor });
    names.push(...page.keys.map(k => k.name));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return names;
}

export async function deleteKeys(kv, names) {
  await Promise.all(names.map(name => kv.delete(name)));
}
