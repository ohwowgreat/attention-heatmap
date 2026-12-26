import { drawDots, overlay } from '/draw.js';
import { connect } from '/live.js';
import { load, save } from '/store.js';

const $ = id => document.getElementById(id);
const code = location.pathname.split('/')[2];
if (!code) location.replace('/');
const api = '/api/rooms/' + code;
const STORE = 'heatmap:student:' + code;

// token marks this browser, so answering again replaces the earlier answer
const newToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
const saved = load(STORE) ?? { token: newToken(), answer: null };
save(STORE, saved);

let round = null;
let imageId = null;
let imageReady = false;
let clicks = [];
let submitting = false;
let pending = null; // state that arrived while an answer was being sent

const redraw = overlay($('main-img'), $('overlay-canvas'), (ctx, W, H) => drawDots(ctx, W, H, clicks));
$('room-badge').textContent = code;

// ── Screens ──

const SCREENS = { message: ['message-screen'], answer: ['canvas-wrapper', 'input-panel'], done: ['confirm-screen'] };
function show(screen) {
  for (const [name, ids] of Object.entries(SCREENS)) for (const id of ids) $(id).hidden = name !== screen;
}

function showMessage(title, text, { icon = '◌', link = false } = {}) {
  $('message-icon').textContent = icon;
  $('message-title').textContent = title;
  $('message-text').textContent = text;
  $('message-link').hidden = !link;
  show('message');
}

// ── Room state ──

function applyState(state) {
  if (submitting) { pending = state; return; }
  if (state.round === round) return;
  const first = round === null;
  const sameImage = state.imageId === imageId;
  const hadImage = imageId !== null;
  ({ round, imageId } = state);

  if (!imageId) {
    showMessage('Waiting for your teacher', "They haven't chosen an image yet. It will appear here automatically.");
    return;
  }
  setClicks([]);
  $('reason-input').value = '';
  $('submit-error').hidden = true;
  if (!first && hadImage) {
    showNotice(sameImage ? 'Your teacher cleared the answers. Tap where your eye goes again.'
      : 'Your teacher changed the image. Tap where your eye goes on this one.');
  } else showNotice('');

  if (!sameImage) loadImage();
  else if (imageReady) showAnswerOrDone(); // otherwise loadImage is still working on it
}

async function loadImage() {
  const wanted = imageId;
  imageReady = false;
  const img = $('main-img');
  img.src = `${api}/image/${wanted}`;
  try { await img.decode(); } catch {
    if (wanted !== imageId) return;
    showMessage('Loading the image…', 'This is taking longer than usual. Trying again.');
    setTimeout(() => { if (wanted === imageId) loadImage(); }, 4000);
    return;
  }
  if (wanted !== imageId) return;
  imageReady = true;
  showAnswerOrDone();
}

function showAnswerOrDone() {
  const answer = saved.answer?.round === round ? saved.answer : null;
  if (answer) {
    setClicks(answer.clicks);
    $('name-input').value = answer.name;
    $('reason-input').value = answer.reason;
  }
  show(answer ? 'done' : 'answer');
}

function showNotice(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

// ── Tapping ──

const PROMPTS = [
  ['Tap #1:', 'Where does your eye go first?'],
  ['Tap #2:', 'Where does your eye go second?'],
  ['Tap #3:', 'Where does your eye go third?'],
  ['All done.', 'Add a reason or submit.'],
];

function setClicks(next) {
  clicks = next;
  document.querySelectorAll('.click-dot').forEach((dot, i) => {
    dot.classList.toggle('done', i < clicks.length);
    dot.classList.toggle('active', i === clicks.length);
  });
  const [lead, text] = PROMPTS[clicks.length];
  $('instruction').replaceChildren(Object.assign(document.createElement('strong'), { textContent: lead }), ' ' + text);
  $('answer-fields').hidden = clicks.length === 0;
  redraw();
}

$('canvas-wrapper').addEventListener('click', e => {
  if (submitting || clicks.length >= 3) return;
  const rect = $('main-img').getBoundingClientRect();
  const nx = (e.clientX - rect.left) / rect.width;
  const ny = (e.clientY - rect.top) / rect.height;
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return;
  showNotice('');
  setClicks([...clicks, { nx, ny, order: clicks.length + 1 }]);
});
$('undo').addEventListener('click', () => setClicks(clicks.slice(0, -1)));
$('start-over').addEventListener('click', () => { setClicks([]); $('reason-input').value = ''; });
$('change-answer').addEventListener('click', () => { show('answer'); redraw(); });

// ── Submitting ──

function setSubmitting(on) {
  submitting = on;
  for (const id of ['submit', 'undo', 'start-over']) $(id).disabled = on;
  $('submit').textContent = on ? 'Submitting…' : 'Submit →';
}

$('submit').addEventListener('click', async () => {
  const answer = { round, clicks, name: $('name-input').value.trim(), reason: $('reason-input').value.trim() };
  $('submit-error').hidden = true;
  setSubmitting(true);
  let status = 0;
  try {
    const res = await fetch(api + '/answer', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...answer, student: saved.token }),
    });
    status = res.status;
  } catch { /* status stays 0 */ }
  setSubmitting(false);

  if (status === 200) {
    saved.answer = answer;
    save(STORE, saved);
    show('done');
  } else if (status === 404) {
    return onMessage({ type: 'closed' });
  } else if (status !== 409) {
    $('submit-error').textContent = status === 0 ? 'Could not reach the server. Check your connection and try again.'
      : status === 429 ? 'This room is full.' : 'That didn’t save. Please try again.';
    $('submit-error').hidden = false;
  }

  if (pending) {
    const state = pending;
    pending = null;
    applyState(state);
  } else if (status === 409) {
    try { applyState(await (await fetch(api)).json()); } catch { /* the next update brings it */ }
  }
  if (status === 409) showNotice('Your teacher changed the image or cleared the answers before yours was saved. Please answer again.');
});

// ── Connection ──

function onMessage(message) {
  if (message.type === 'state') applyState(message);
  if (message.type === 'closed') {
    room.stop();
    imageId = null;
    showMessage('This room is closed', 'The code may be wrong, or your teacher has ended the session.', { icon: '✕', link: true });
  }
}

const room = connect(code, {
  onMessage,
  onStatus(status) {
    $('sync').textContent = status === 'offline' ? 'Reconnecting…' : '';
    $('sync').classList.toggle('problem', status === 'offline');
    if (status === 'offline' && round === null) showMessage('Can’t reach the server', 'Check your connection. This page keeps trying.');
  },
});
