// No vowels or look-alikes (0/O, 1/I/L, U/V), so codes are easy to read out and never spell words.
const CODE_ALPHABET = '23456789BCDFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 5;
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

export function isCode(code) {
  return CODE_PATTERN.test(code);
}

export function newCode() {
  // 252 is the largest multiple of 28 in a byte; skipping the rest keeps every letter equally likely
  let code = '';
  while (code.length < CODE_LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < 252) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  }
  return code;
}

const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');

export function newSecret() {
  return hex(crypto.getRandomValues(new Uint8Array(24)));
}

export async function sha256(text) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

export function error(status, message) {
  return Response.json({ error: message }, { status });
}

// 1–3 taps, in order, each inside the image.
export function isValidClicks(clicks) {
  const inRange = n => typeof n === 'number' && n >= 0 && n <= 1;
  return Array.isArray(clicks) && clicks.length >= 1 && clicks.length <= 3 &&
    clicks.every((c, i) => c && inRange(c.nx) && inRange(c.ny) && c.order === i + 1);
}

// Reads at most maxBytes; null if the body is larger.
export async function readBody(request, maxBytes) {
  if (!request.body) return new Uint8Array();
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
