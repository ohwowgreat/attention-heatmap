// Keeps a page in step with its room over a WebSocket. If the connection can't be made (some school
// networks block them) or drops, it checks every 10 seconds instead and keeps trying to reconnect.
//
// onMessage gets the server's messages: state, response, closed, denied.
// onStatus gets 'live', 'polling' or 'offline'.
const POLL_MS = 10_000;
const PING_MS = 20_000;
const PONG_TIMEOUT_MS = 8_000;
const MAX_RETRY_MS = 30_000;

export function connect(code, { key, onMessage, onStatus }) {
  const api = '/api/rooms/' + code;
  let ws = null, live = false, ended = false, retries = 0;
  let pollTimer, retryTimer, pingTimer, pongTimer;

  function deliver(message) {
    if (ended) return;
    if (message.type === 'closed' || message.type === 'denied') stop();
    onMessage(message);
  }

  function stop() {
    ended = true;
    for (const t of [pollTimer, retryTimer, pingTimer, pongTimer]) clearTimeout(t);
    ws?.close();
  }

  async function refresh() {
    try {
      const res = await fetch(api, key ? { headers: { Authorization: 'Bearer ' + key } } : {});
      if (res.status === 404) return deliver({ type: 'closed' });
      if (res.status === 403) return deliver({ type: 'denied' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const state = await res.json();
      if (live || ended) return; // the live connection is ahead of this
      deliver(state);
      onStatus('polling');
    } catch {
      if (!live && !ended) onStatus('offline');
    }
  }

  async function poll() {
    clearTimeout(pollTimer);
    if (live || ended) return;
    if (!document.hidden) await refresh();
    clearTimeout(pollTimer);
    if (!live && !ended) pollTimer = setTimeout(poll, POLL_MS);
  }

  function open() {
    clearTimeout(retryTimer);
    if (ended) return;
    const socket = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${api}/live`);
    // Some networks leave the connection hanging rather than refusing it
    pongTimer = setTimeout(() => drop(socket), PONG_TIMEOUT_MS);
    socket.onopen = () => socket.send(JSON.stringify({ type: 'hello', key }));
    socket.onmessage = ({ data }) => {
      if (socket !== ws) return;
      clearTimeout(pongTimer);
      if (data === 'pong') return;
      const message = JSON.parse(data);
      if (!live && message.type === 'state') {
        live = true;
        retries = 0;
        clearTimeout(pollTimer);
        onStatus('live');
        ping(socket);
      }
      deliver(message);
    };
    socket.onclose = () => drop(socket);
  }

  function ping(socket) {
    clearTimeout(pingTimer);
    pingTimer = setTimeout(() => {
      if (socket !== ws || ended) return;
      socket.send('ping');
      pongTimer = setTimeout(() => drop(socket), PONG_TIMEOUT_MS);
      ping(socket);
    }, PING_MS);
  }

  function drop(socket) {
    if (socket !== ws || ended) return;
    ws = null;
    live = false;
    clearTimeout(pingTimer);
    clearTimeout(pongTimer);
    socket.close();
    poll();
    // Spread out, so a whole class doesn't reconnect at the same moment
    const wait = Math.min(MAX_RETRY_MS, 1000 * 2 ** retries++) * (0.5 + Math.random() / 2);
    retryTimer = setTimeout(open, wait);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden || ended) return;
    if (!ws) { retries = 0; open(); poll(); }
    else if (live) { // a sleeping device can hold a dead connection that still looks open
      const socket = ws;
      clearTimeout(pongTimer);
      try { socket.send('ping'); } catch { return drop(socket); }
      pongTimer = setTimeout(() => drop(socket), PONG_TIMEOUT_MS);
      ping(socket);
    }
  });

  refresh(); // first load doesn't wait for the live connection
  open();
  return { refresh, stop };
}
