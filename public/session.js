// A teacher can run a session in a room or without one. Without a room, everyone using the site
// shares a single session. Both kinds give the pages the same functions:
//
// connect({ onMessage, onStatus })  keeps the page up to date, see live.js
// getState()                        { round, imageId, responses (teachers only) }
// imageUrl(imageId)
// submit(answer, student)           resolves to the HTTP status, 0 when offline
// putImage(jpeg), reset()           teachers only, resolve to the new state
import { connect } from '/live.js';

export const openSession = (code, options = {}) => code ? roomSession(code, options) : sharedSession(options);

async function json(url, options) {
  const res = await fetch(url, options);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

const send = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const status = (url, options) => fetch(url, options).then(res => res.status, () => 0);

function roomSession(code, { key }) {
  const api = '/api/rooms/' + code;
  const headers = key ? { Authorization: 'Bearer ' + key } : {};
  return {
    connect: handlers => connect(code, { key, ...handlers }),
    getState: () => json(api, { headers }),
    imageUrl: id => `${api}/image/${id}`,
    submit: (answer, student) => status(api + '/answer', send('PUT', { ...answer, student })),
    putImage: body => json(api + '/image', { method: 'PUT', headers, body }),
    reset: () => json(api + '/responses', { method: 'DELETE', headers }),
    remove: () => json(api, { method: 'DELETE', headers }),
  };
}

const WAITING_MS = 5_000; // no image yet
const POLL_MS = 10_000; // each teacher check uses one of Cloudflare's 1,000 free KV list requests per day

function sharedSession({ teacher = false }) {
  // Image ids sort by upload time. '' is before all of them.
  let imageId = '';
  let src = null;

  // Here the image id doubles as the round
  const stateFor = (id, responses) => ({ type: 'state', round: id, imageId: id || null, responses });

  async function getState() {
    const image = await json('/api/image' + (imageId ? '?id=' + imageId : ''));
    if (image.src && image.id > imageId) ({ id: imageId, src } = image); // the server can briefly return an older one
    const id = imageId;
    if (!teacher) return stateFor(id);
    const { sessions } = id ? await json('/api/sessions?image=' + id) : { sessions: [] };
    return stateFor(id, sessions.map((s, i) => ({ id: i + 1, ...s })));
  }

  return {
    getState,
    imageUrl: () => src,
    submit: ({ round, ...answer }, student) => status('/api/sessions', send('POST', { ...answer, imageId: round, student })),

    async putImage(blob) {
      const next = await dataUrl(blob);
      const { id } = await json('/api/image', send('POST', { src: next }));
      imageId = id;
      src = next;
      return stateFor(id, []);
    },

    async reset() {
      await json('/api/sessions', { method: 'DELETE' });
      return stateFor(imageId, []);
    },

    connect({ onMessage, onStatus }) {
      let timer;
      async function poll() {
        clearTimeout(timer);
        if (!document.hidden) {
          try {
            onMessage(await getState());
            onStatus('polling');
          } catch { onStatus('offline'); }
        }
        clearTimeout(timer);
        timer = setTimeout(poll, imageId ? POLL_MS : WAITING_MS);
      }
      document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
      poll();
    },
  };
}

const dataUrl = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});
