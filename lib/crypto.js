// Answer normalization and payload encryption.
// A payload is AES-GCM encrypted with a key derived (PBKDF2-SHA512) from the
// normalized answer, so a correct answer is exactly one that decrypts.

const ITERATIONS = 250000;
const subtle = globalThis.crypto.subtle;

// A pair of map coordinates and nothing else. Maps apps copy five or more
// decimal places; the hunt works in three, so round what was pasted. Two rough
// numbers (30.51, -97.69) cover half the town, so at least one needs three.
const PAIR = /^[^\dA-Z]*(\d{1,3}\.\d+)[^\dA-Z]*N?[^\dA-Z]+(\d{1,3}\.\d+)[^\dA-Z]*W?[^\dA-Z]*$/i;

function roundCoordinates(text) {
  const m = text.match(PAIR);
  if (!m || !m.slice(1).some((n) => n.split(".")[1].length >= 3)) return text;
  return m.slice(1).map((n) => Number(n).toFixed(3)).join(" ");
}

export function normalizeAnswer(text) {
  return roundCoordinates(String(text ?? ""))
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function combineAnswers(normalizedList) {
  return normalizedList.join("|");
}

function toB64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// The slow step, on purpose: it's what makes answers hard to guess.
async function deriveRawKey(normalized, saltB64) {
  const base = await subtle.importKey("raw", new TextEncoder().encode(normalized), "PBKDF2", false, ["deriveBits"]);
  const params = { name: "PBKDF2", hash: "SHA-512", salt: fromB64(saltB64), iterations: ITERATIONS };
  return new Uint8Array(await subtle.deriveBits(params, base, 256));
}

function aesKey(raw) {
  return subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptPayload(payload, normalized) {
  const salt = toB64(globalThis.crypto.getRandomValues(new Uint8Array(16)));
  const ivBytes = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(await deriveRawKey(normalized, salt));
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const data = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: ivBytes }, key, plain));
  return { salt, iv: toB64(ivBytes), data: toB64(data) };
}

async function decryptWith(box, raw) {
  try {
    const plain = await subtle.decrypt({ name: "AES-GCM", iv: fromB64(box.iv) }, await aesKey(raw), fromB64(box.data));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}

// null for a malformed box, which then decrypts to nothing.
function rawKeyFor(box, normalized) {
  return deriveRawKey(normalized, box.salt).catch(() => null);
}

export async function decryptPayload(box, normalized) {
  return decryptWith(box, await rawKeyFor(box, normalized));
}

// A built lock holds one box, or several when it accepts several answers.
// Returns { payload, saved } from whichever box the answer opens, or null.
// Pass saved back in next time to skip the slow step. It's used only for the same
// answer and the same build of the hunt (each build has new salts).
export async function openLockSaving(lock, normalized, saved) {
  const boxes = lock.boxes ?? [lock.box];
  if (saved?.answer === normalized) {
    const box = boxes.find((b) => b.salt === saved.salt);
    const payload = box && await openWithSaved(box, saved.key);
    if (payload) return { payload, saved };
  }
  const tries = await Promise.all(boxes.map(async (box) => {
    const raw = await rawKeyFor(box, normalized);
    const payload = await decryptWith(box, raw);
    return payload && { payload, saved: { salt: box.salt, answer: normalized, key: toB64(raw) } };
  }));
  return tries.find((t) => t) ?? null;
}

async function openWithSaved(box, keyB64) {
  try {
    return await decryptWith(box, fromB64(keyB64));
  } catch {
    return null; // not even base64
  }
}

export async function openLock(lock, normalized) {
  return (await openLockSaving(lock, normalized))?.payload ?? null;
}
