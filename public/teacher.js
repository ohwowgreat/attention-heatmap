import { countStudents, distance, findAreas, imageSize } from '/analysis.js';
import { drawAreas, drawDots, drawHeatmap, drawSelection, overlay, percent } from '/draw.js';
import { createRoom, showRooms } from '/rooms.js';
import { openSession } from '/session.js';
import { forgetTeacherKey, saveTeacherKey, teacherKey } from '/store.js';
import qrcode from '/vendor/qrcode.mjs';

const $ = id => document.getElementById(id);
const code = location.pathname.split('/')[2]?.toUpperCase(); // none when working without a room

// A private link carries the key in the #fragment. Save it, then hide it from the address bar,
// because this screen is often projected. It stays only if the browser refused to save it.
const linkKey = /^#key=([0-9a-f]+)$/.exec(location.hash)?.[1];
if (code && linkKey && saveTeacherKey(code, linkKey)) history.replaceState(null, '', location.pathname);
const key = code ? linkKey ?? teacherKey(code) : null;
const session = openSession(code, { key, teacher: true });

let round = null;
let imageId = null;
let responses = new Map();

// ── Session state ──

function applyState(state) {
  if (round !== null && state.round < round) return; // an older reply arriving late
  if (state.round !== round) { responses = new Map(); spot = null; }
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
  refreshViews();
}

function showImage(id) {
  imageId = id;
  $('upload-zone').hidden = Boolean(id);
  $('stage').hidden = !id;
  for (const control of ['view-bar', 'discussion', 'new-image', 'csv', 'reset']) $(control).hidden = !id;
  if (id) $('main-img').src = session.imageUrl(id);
}

function endWith(title, text) {
  setDiscussion(false);
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  for (const id of ['show-join', 'counter', 'controls', 'upload-zone', 'stage', 'view-bar']) $(id).hidden = true;
  $('message-title').textContent = title;
  $('message-text').textContent = text;
  $('message-link').hidden = false;
  $('message-screen').hidden = false;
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
    applyState(await session.putImage(blob));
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

// ── Views ──

const SPOT_RADIUS = 0.08; // how much of the picture a click covers in the dots and heatmap views
const ORDINAL = { 1: 'first', 2: 'second', 3: 'third' };

let view = 'dots';
let order = 'all';
let spot = null; // where the teacher clicked, { nx, ny }
let panelOpen = false;
let showNames = false; // off by default: this screen is often projected

// What the image and the panel both show, worked out once per change
let shown = { taps: [], areas: [], outside: 0, area: null, selected: null };

function refreshViews() {
  const img = $('main-img');
  if (!img.naturalWidth) return;
  const size = imageSize(img.naturalWidth, img.naturalHeight);
  const taps = [...responses.values()].flatMap(r => r.clicks.map(c => ({ ...c, student: r.id })))
    .filter(t => order === 'all' || t.order === Number(order));
  const { areas, outside } = view === 'areas' ? findAreas(taps, size) : { areas: [], outside: 0 };

  let area = null, selected = null;
  if (spot && view === 'areas') {
    area = areas.filter(a => distance(a, spot, size) <= a.radius)
      .sort((a, b) => distance(a, spot, size) - distance(b, spot, size))[0] ?? null;
    selected = area?.taps ?? null;
  } else if (spot) {
    selected = taps.filter(t => distance(t, spot, size) <= SPOT_RADIUS);
  }
  if (!selected?.length) { selected = null; spot = null; }
  shown = { taps, areas, outside, area, selected };

  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === view));
  document.querySelectorAll('[data-order]').forEach(b => b.setAttribute('aria-pressed', b.dataset.order === order));
  $('reasons').setAttribute('aria-pressed', panelOpen);
  $('canvas-wrapper').classList.toggle('heat', view === 'heatmap');
  $('scale').hidden = view !== 'heatmap';
  $('caption').textContent = caption();
  $('panel').hidden = !panelOpen;
  if (panelOpen) fillPanel();
  redraw();
}

const redraw = overlay($('main-img'), $('overlay-canvas'), (ctx, W, H) => {
  const { taps, areas, area } = shown;
  if (view === 'heatmap') drawHeatmap(ctx, W, H, taps);
  else if (view === 'areas') drawAreas(ctx, W, H, taps, areas, { order, selected: area });
  else drawDots(ctx, W, H, taps);
  if (spot && view !== 'areas') drawSelection(ctx, W, H, spot, SPOT_RADIUS);
});
$('main-img').addEventListener('load', refreshViews);

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function caption() {
  const { taps, areas, outside } = shown;
  if (!responses.size) return 'Answers will appear here as students submit them.';
  if (!taps.length) return `Nobody has made a ${ORDINAL[order]} tap yet.`;
  if (view !== 'areas') return 'Select a spot to see how many looked there and why.';
  if (!areas.length) return 'No shared areas yet. One appears when two students look at the same place.';
  const who = order === 'all' ? 'looked in each area' : `looked there ${ORDINAL[order]}`;
  return `Share of students who ${who}.` + (outside ? ` ${plural(outside, 'tap')} fell outside.` : '');
}

// ── Panel ──

const item = (...children) => {
  const li = document.createElement('li');
  li.append(...children);
  return li;
};
const element = (tag, textContent, className = '') => Object.assign(document.createElement(tag), { textContent, className });

function fillPanel() {
  const { taps, areas, area, selected } = shown;
  const inside = selected ?? taps;
  const students = countStudents(inside), total = countStudents(taps);

  $('panel-title').textContent = area ? `Area ${area.label}` : selected ? 'This spot' : 'Whole image';
  const looked = order === 'all' ? 'looked here' : `looked here ${ORDINAL[order]}`;
  $('panel-summary').textContent = selected
    ? `${percent(students / total)} ${looked} (${students} of ${plural(total, 'student')}).`
    : total ? `${plural(total, 'student')} so far. Select a spot on the image to see just the students who looked there.`
      : 'No answers yet.';

  $('panel-counts').hidden = !selected || order !== 'all';
  $('panel-counts').replaceChildren(...[1, 2, 3].map(n =>
    item(element('i', '', 'key key-' + n), `${['1st', '2nd', '3rd'][n - 1]}: ${inside.filter(t => t.order === n).length}`)));

  $('panel-areas').hidden = view !== 'areas' || Boolean(selected);
  $('panel-areas').replaceChildren(...areas.map(a => {
    const button = document.createElement('button');
    button.append(element('b', a.label), element('strong', percent(a.share)), element('span', plural(a.students, 'student')));
    button.addEventListener('click', () => { spot = { nx: a.nx, ny: a.ny }; refreshViews(); $('panel-title').focus(); });
    return item(button);
  }));

  // Students are asked why they looked at their first spot, so a reason only belongs to a first tap
  const first = inside.filter(t => t.order === 1).map(t => responses.get(t.student));
  const given = first.filter(r => r.reason);
  $('panel-reasons').hidden = !taps.length;
  $('show-names').hidden = !given.length;
  $('show-names').textContent = showNames ? 'Hide names' : 'Show names';
  $('reason-list').replaceChildren(...given.map(r =>
    item(...(showNames ? [element('span', r.name || 'Anonymous', 'name')] : []), `“${r.reason}”`)));
  const without = first.length - given.length;
  $('reason-note').textContent = order === '2' || order === '3'
    ? 'Students only explained their first look. Choose “1st” to read their reasons.'
    : !first.length ? 'Nobody looked here first.'
      : !without ? '' : `${plural(without, 'student')} gave no reason.`;
  $('show-all').hidden = !selected;
}

document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { view = b.dataset.view; refreshViews(); }));
document.querySelectorAll('[data-order]').forEach(b => b.addEventListener('click', () => { order = b.dataset.order; refreshViews(); }));
$('canvas-wrapper').addEventListener('click', e => {
  const rect = $('main-img').getBoundingClientRect();
  spot = { nx: (e.clientX - rect.left) / rect.width, ny: (e.clientY - rect.top) / rect.height };
  refreshViews();
  if (spot && !panelOpen) { panelOpen = true; refreshViews(); }
});
$('reasons').addEventListener('click', () => { panelOpen = !panelOpen; if (!panelOpen) spot = null; refreshViews(); });
$('close-panel').addEventListener('click', () => { panelOpen = false; spot = null; refreshViews(); $('reasons').focus(); });
$('show-all').addEventListener('click', () => { spot = null; refreshViews(); $('panel-title').focus(); });
$('show-names').addEventListener('click', () => { showNames = !showNames; refreshViews(); });

// ── Controls ──

function setDiscussion(on) {
  document.body.classList.toggle('discussion', on);
  $('exit-discussion').hidden = !on;
}
$('discussion').addEventListener('click', () => setDiscussion(true));
$('exit-discussion').addEventListener('click', () => setDiscussion(false));
document.addEventListener('keydown', e => { if (e.key === 'Escape') setDiscussion(false); });

$('reset').addEventListener('click', async () => {
  if (!confirm(`Clear ${count()}? The image stays, and students can answer again${code ? '' : ' with “Change my answer”'}.`)) return;
  try {
    applyState(await session.reset());
    toast('Responses cleared');
  } catch { toast('Reset failed — check your connection'); }
});

$('delete-room').addEventListener('click', async () => {
  if (!confirm(`Delete room ${code} and everything in it? This can't be undone.`)) return;
  try {
    connection.stop();
    await session.remove();
    forgetTeacherKey(code);
    endWith('Room deleted', 'The image and all responses are gone.');
  } catch {
    toast('Delete failed — check your connection');
    connection = start();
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
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `attention_heatmap${code ? '_' + code : ''}.csv` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

// ── Sharing ──

const studentUrl = location.origin + (code ? '/r/' + code : '/student');
$('show-join').textContent = code || 'Share with students';
$('show-join').className = code ? 'room-code' : 'pill pill-accent';
$('join-lead').textContent = code ? `Go to ${location.host} and enter` : 'Go to';
$('join-code').textContent = code || `${location.host}/student`;
$('join-code').className = code ? 'join-code' : 'join-url';
$('settings-code').textContent = code;
$('settings').textContent = code ? 'Room' : 'Use a room';
const qr = qrcode(0, 'M');
qr.addData(studentUrl);
qr.make();
$('qr').innerHTML = qr.createSvgTag({ scalable: true, margin: 0 });

$('show-join').addEventListener('click', () => $('join-dialog').showModal());
$('settings').addEventListener('click', () => {
  if (code) return $('settings-dialog').showModal();
  showRooms($('my-rooms'), $('room-list'));
  $('rooms-error').hidden = true;
  $('rooms-dialog').showModal();
});
$('create-room').addEventListener('click', async () => {
  $('create-room').disabled = true;
  try { await createRoom(); } catch (err) {
    $('rooms-error').textContent = err.message;
    $('rooms-error').hidden = false;
    $('create-room').disabled = false;
  }
});
window.addEventListener('pageshow', e => { if (e.persisted) $('create-room').disabled = false; });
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
const start = () => session.connect({
  onMessage,
  onStatus(status) {
    $('sync').textContent = SYNC[status];
    $('sync').classList.toggle('problem', status === 'offline');
    if (status === 'offline' && round === null) $('message-title').textContent = 'Can’t reach the server. Still trying…';
  },
});

let connection = null;
if (!code || key) connection = start();
else endWith('This device doesn’t have the key', `To manage room ${code}, open your private link here. Students should use the start page.`);
