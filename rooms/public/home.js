import { saveTeacherKey, teacherCodes } from '/store.js';

const $ = id => document.getElementById(id);

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = false;
}

if (location.search === '?unknown') {
  showError("That room code isn't right. Codes are 5 letters and numbers.");
  history.replaceState(null, '', '/');
}

$('join-form').addEventListener('submit', async e => {
  e.preventDefault();
  const code = $('code').value.trim().toUpperCase();
  try {
    const res = await fetch('/api/rooms/' + encodeURIComponent(code));
    if (res.ok) location.href = '/r/' + code;
    else if (res.status === 404) showError(`There's no room ${code}. Check the code with your teacher.`);
    else showError('Something went wrong. Please try again.');
  } catch {
    showError('Could not reach the server. Check your connection.');
  }
});

$('create').addEventListener('click', async () => {
  $('create').disabled = true;
  try {
    const res = await fetch('/api/rooms', { method: 'POST' });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    saveTeacherKey(body.code, body.key);
    // The key travels in the #fragment too, in case this browser blocks storage. It is never sent to the server.
    location.href = `/teach/${body.code}#key=${body.key}`;
  } catch (err) {
    showError(err instanceof TypeError ? 'Could not reach the server. Check your connection.' : err.message);
    $('create').disabled = false;
  }
});

function showRooms() {
  const codes = teacherCodes();
  $('my-rooms').hidden = codes.length === 0;
  $('room-list').replaceChildren(...codes.map(code => {
    const link = Object.assign(document.createElement('a'), { href: '/teach/' + code, textContent: code, className: 'pill pill-ghost' });
    const item = document.createElement('li');
    item.append(link);
    return item;
  }));
}
showRooms();
window.addEventListener('pageshow', e => { if (e.persisted) { $('create').disabled = false; showRooms(); } });
