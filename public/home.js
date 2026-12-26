import { createRoom, showRooms } from '/rooms.js';

const $ = id => document.getElementById(id);

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = false;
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
  try { await createRoom(); } catch (err) {
    showError(err.message);
    $('create').disabled = false;
  }
});

const listRooms = () => showRooms($('my-rooms'), $('room-list'));
listRooms();
window.addEventListener('pageshow', e => { if (e.persisted) { $('create').disabled = false; listRooms(); } });
