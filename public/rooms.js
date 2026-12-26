// Creating rooms and listing the ones this device can manage. Used by the start and teacher pages.
import { saveTeacherKey, teacherCodes } from '/store.js';

// Opens the new room, or throws an error with a message for the teacher.
export async function createRoom() {
  let res;
  try { res = await fetch('/api/rooms', { method: 'POST' }); } catch {
    throw new Error('Could not reach the server. Check your connection.');
  }
  const { code, key, error } = await res.json().catch(() => ({}));
  if (!res.ok || !code) throw new Error(error ?? 'Could not create a room. Please try again.');
  saveTeacherKey(code, key);
  // The key travels in the #fragment too, in case this browser blocks storage. It is never sent to the server.
  location.href = `/teach/${code}#key=${key}`;
}

// Fills `list` with links and hides `box` when there are none.
export function showRooms(box, list) {
  const codes = teacherCodes();
  box.hidden = codes.length === 0;
  list.replaceChildren(...codes.map(code => {
    const item = document.createElement('li');
    item.append(Object.assign(document.createElement('a'), { href: '/teach/' + code, textContent: code, className: 'pill pill-ghost' }));
    return item;
  }));
}
