// Small wrapper so the app still works for one visit when the browser blocks storage.
const memory = new Map();

export function load(key) {
  try { return JSON.parse(localStorage.getItem(key)) ?? memory.get(key) ?? null; } catch { return memory.get(key) ?? null; }
}

// True if it will still be there after a reload.
export function save(key, value) {
  memory.set(key, value);
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export function forget(key) {
  memory.delete(key);
  try { localStorage.removeItem(key); } catch { /* nothing stored */ }
}

const TEACHER = 'heatmap:teacher:';
export const teacherKey = code => load(TEACHER + code);
export const saveTeacherKey = (code, key) => save(TEACHER + code, key);
export const forgetTeacherKey = code => forget(TEACHER + code);
export function teacherCodes() {
  try {
    return Object.keys(localStorage).filter(k => k.startsWith(TEACHER)).map(k => k.slice(TEACHER.length)).sort();
  } catch { return []; }
}
