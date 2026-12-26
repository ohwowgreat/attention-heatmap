import { drawAverages, drawDots, drawHeatmap, overlay } from '/draw.js';
import { connect } from '/live.js';
import { forgetTeacherKey, saveTeacherKey, teacherKey } from '/store.js';
import qrcode from '/vendor/qrcode.mjs';

const $ = id => document.getElementById(id);
const code = location.pathname.split('/')[2];
if (!code) location.replace('/');
const api = '/api/rooms/' + code;

// A private link carries the key in the #fragment. Save it, then hide it from the address bar,
// because this screen is often projected. It stays only if the browser refused to save it.
const linkKey = /^#key=([0-9a-f]+)$/.exec(location.hash)?.[1];
if (linkKey && saveTeacherKey(code, linkKey)) history.replaceState(null, '', location.pathname);
const key = linkKey ?? teacherKey(code);

let round = null;
let imageId = null;
let responses = new Map();
let view = 'all';

const redraw = overlay($('main-img'), $('overlay-canvas'), (ctx, W, H) => {
  const points = [...responses.values()].flatMap(r => r.clicks);
  if (view === 'heatmap') drawHeatmap(ctx, W, H, points);
  else if (view === 'avg') drawAverages(ctx, W, H, points);
  else drawDots(ctx, W, H, view === 'all' ? points : points.filter(p => p.order === Number(view)));
});

// ── Room state ──

function applyState(state) {
  if (round !== null && state.round < round) return; // an older reply arriving late
  if (state.round !== round) responses = new Map();
  if (state.responses) responses = new Map(state.responses.map(r => [r.id, r]));
  round = state.round;
  $('message-screen').hidden = true;
  for (const id of ['show-join', 'counter', 'controls']) $(id).hidden = false;
  if (state.imageId !== imageId || !imageId) showImage(state.imageId);
  update();
}

function update() {
  $('response-count').textContent = responses.size;
  $('response-word').textContent = responses.size === 1 ? 'response' : 'responses';
  redraw();
}

function showImage(id) {
  imageId = id;
  $('upload-zone').hidden = Boolean(id);
  $('canvas-wrapper').hidden = !id;
  for (const control of ['view-bar', 'discussion', 'new-image', 'csv', 'reset']) $(control).hidden = !id;
  if (id) $('main-img').src = `${api}/image/${id}`;
}

function endWith(title, text) {
  setDiscussion(false);
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  for (const id of ['show-join', 'counter', 'controls', 'upload-zone', 'canvas-wrapper']) $(id).hidden = true;
  $('message-title').textContent = title;
  $('message-text').textContent = text;
  $('message-link').hidden = false;
  $('message-screen').hidden = false;
}

async function teacherFetch(path, options) {
  const res = await fetch(api + path, { ...options, headers: { Authorization: 'Bearer ' + key } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

// ── Image ──

const MAX_SIDE = 2000;
const MAX_BYTES = 4 * 1024 * 1024; // same limit as the server

// Shrinks to a size phones load quickly and converts to JPEG, which every device can show.
// Redrawing also drops hidden photo details such as location.
async function prepareImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    if (!longest) return null;
    const vector = file.type === 'image/svg+xml';
    const scale = vector ? MAX_SIDE / longest : Math.min(1, MAX_SIDE / longest);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // JPEG has no transparency
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.88, 0.7, 0.5]) {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= MAX_BYTES) return blob;
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

let uploading = false;
async function upload(file) {
  if (!file || uploading) return;
  uploading = true;
  try {
    const blob = await prepareImage(file);
    if (!blob) return toast('That file could not be opened as an image');
    if (responses.size && !confirm(`Change the image? This clears ${count()}.`)) return;
    toast('Uploading…');
    applyState(await teacherFetch('/image', { method: 'PUT', body: blob }));
    toast('Image ready for students');
  } catch {
    toast('Upload failed — check your connection');
  } finally {
    uploading = false;
  }
}
const count = () => responses.size === 1 ? '1 response' : `${responses.size} responses`;

$('upload-zone').addEventListener('click', () => $('file-input').click());
$('new-image').addEventListener('click', () => $('file-input').click());
$('file-input').addEventListener('change', e => { upload(e.target.files[0]); e.target.value = ''; });
document.addEventListener('dragover', e => { e.preventDefault(); $('upload-zone').classList.add('drag-over'); });
document.addEventListener('dragleave', () => $('upload-zone').classList.remove('drag-over'));
document.addEventListener('drop', e => {
  e.preventDefault();
  $('upload-zone').classList.remove('drag-over');
  if (round !== null) upload(e.dataTransfer.files[0]);
});

// ── Controls ──

function setView(next) {
  view = next;
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === view));
  redraw();
}
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
setView('all');

function setDiscussion(on) {
  document.body.classList.toggle('discussion', on);
  $('exit-discussion').hidden = !on;
}
$('discussion').addEventListener('click', () => setDiscussion(true));
$('exit-discussion').addEventListener('click', () => setDiscussion(false));
document.addEventListener('keydown', e => { if (e.key === 'Escape') setDiscussion(false); });

$('reset').addEventListener('click', async () => {
  if (!confirm(`Clear ${count()}? The image stays, and students can answer again.`)) return;
  try {
    applyState(await teacherFetch('/responses', { method: 'DELETE' }));
    toast('Responses cleared');
  } catch { toast('Reset failed — check your connection'); }
});

$('delete-room').addEventListener('click', async () => {
  if (!confirm(`Delete room ${code} and everything in it? This can't be undone.`)) return;
  try {
    room.stop();
    await teacherFetch('', { method: 'DELETE' });
    forgetTeacherKey(code);
    endWith('Room deleted', 'The image and all responses are gone.');
  } catch {
    toast('Delete failed — check your connection');
    room = start();
  }
});

// Spreadsheets run cells that start with these characters as formulas, so mark them as text
const csvText = text => `"${(text ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
$('csv').addEventListener('click', () => {
  if (!responses.size) return toast('No responses to export yet');
  const rows = [['StudentIndex', 'StudentName', 'ClickOrder', 'NormX', 'NormY', 'Reason']];
  [...responses.values()].forEach((r, i) => r.clicks.forEach(c =>
    rows.push([i + 1, csvText(r.name), c.order, c.nx.toFixed(4), c.ny.toFixed(4), csvText(r.reason)])));
  // The leading mark tells Excel the file is UTF-8, so accented names survive
  const blob = new Blob(['\ufeff' + rows.map(r => r.join(',')).join('\n')], { type: 'text/csv' });
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `attention_heatmap_${code}.csv` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

// ── Sharing ──

const studentUrl = `${location.origin}/r/${code}`;
$('show-join').textContent = $('join-code').textContent = $('settings-code').textContent = code;
$('join-host').textContent = location.host;
const qr = qrcode(0, 'M');
qr.addData(studentUrl);
qr.make();
$('qr').innerHTML = qr.createSvgTag({ scalable: true, margin: 0 });

$('show-join').addEventListener('click', () => $('join-dialog').showModal());
$('settings').addEventListener('click', () => $('settings-dialog').showModal());
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));

async function copy(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
    toast(message);
  } catch { prompt('Copy this link:', text); }
}
$('copy-student').addEventListener('click', () => copy(studentUrl, 'Student link copied'));
$('copy-private').addEventListener('click', () => copy(`${location.origin}/teach/${code}#key=${key}`, 'Private link copied — keep it to yourself'));

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500);
}

// ── Connection ──

function onMessage(message) {
  if (message.type === 'state') applyState(message);
  if (message.type === 'response' && message.round === round) {
    responses.set(message.response.id, message.response);
    update();
  }
  if (message.type === 'closed') {
    forgetTeacherKey(code);
    endWith('This room no longer exists', 'Rooms are deleted after 7 days without activity.');
  }
  if (message.type === 'denied') {
    forgetTeacherKey(code);
    endWith('This link doesn’t open the room', 'The private key doesn’t match. Open the room with your full private link.');
  }
}

const SYNC = { live: 'live', polling: 'every 10s', offline: 'offline' };
const start = () => connect(code, {
  key,
  onMessage,
  onStatus(status) {
    $('sync').textContent = SYNC[status];
    $('sync').classList.toggle('problem', status === 'offline');
    if (status === 'offline' && round === null) $('message-title').textContent = 'Can’t reach the server. Still trying…';
  },
});

let room = null;
if (key) room = start();
else endWith('This device doesn’t have the key', `To manage room ${code}, open your private link here. Students should use the start page.`);
