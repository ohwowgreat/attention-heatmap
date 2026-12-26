import { error, isCode, newCode, newSecret, sha256 } from './util.js';

export { Room } from './room.js';

export default {
  async fetch(request, env) {
    const [area, resource, code] = new URL(request.url).pathname.split('/').filter(Boolean);
    if (area !== 'api' || resource !== 'rooms') return error(404, 'Not found');
    if (code === undefined) {
      return request.method === 'POST' ? createRoom(request, env) : error(405, 'Method not allowed');
    }
    if (!isCode(code)) return error(404, 'No such room');
    return env.ROOMS.getByName(code).fetch(request);
  },
};

async function createRoom(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const { success } = await env.CREATE_LIMIT.limit({ key: ip });
  if (!success) return error(429, 'Too many rooms created. Wait a minute and try again.');

  const key = newSecret();
  const keyHash = await sha256(key);
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode();
    if (await env.ROOMS.getByName(code).create(keyHash)) {
      return Response.json({ code, key }, { status: 201 });
    }
  }
  return error(503, 'Could not create a room. Please try again.');
}
