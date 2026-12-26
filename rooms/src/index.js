import { error, isCode, newCode, newSecret, sha256 } from './util.js';

export { Room } from './room.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const [area, ...rest] = url.pathname.split('/').filter(Boolean);

    if (area === 'api') return api(request, env, rest);

    // Room pages. Static files are served before this code runs.
    if ((area === 'r' || area === 'teach') && rest.length === 1) {
      const code = rest[0].toUpperCase();
      if (!isCode(code)) return Response.redirect(url.origin + '/?unknown', 302);
      if (code !== rest[0]) return Response.redirect(`${url.origin}/${area}/${code}`, 302);
      return env.ASSETS.fetch(new URL(area === 'r' ? '/student' : '/teacher', url));
    }
    return env.ASSETS.fetch(request);
  },
};

async function api(request, env, [resource, code]) {
  if (resource !== 'rooms') return error(404, 'Not found');
  if (code === undefined) {
    return request.method === 'POST' ? createRoom(request, env) : error(405, 'Method not allowed');
  }
  if (!isCode(code)) return error(404, 'No such room');
  return env.ROOMS.getByName(code).fetch(request);
}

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
