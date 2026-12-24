// Player progress: what's solved, when puzzles appeared, and hints shown.
// Saved in the browser, and shareable as a "progress code".

export const STORAGE_KEY = "bassLedger.progress.v1";
const BAD_CODE = "That progress code isn't valid";

export function emptyProgress() {
  return { v: 1, solved: {}, unlockedAt: {}, hintsShown: {} };
}

function isPlainObject(x) {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}

// Keep only well-formed entries, so one bad value never discards everything.
function sanitize(p) {
  if (!isPlainObject(p) || p.v !== 1) return null;
  if (![p.solved, p.unlockedAt, p.hintsShown].every(isPlainObject)) return null;
  const pick = (obj, ok) => {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k !== "__proto__" && ok(v)) out[k] = v;
    }
    return out;
  };
  return {
    v: 1,
    solved: pick(p.solved, (s) => typeof s === "string"),
    unlockedAt: pick(p.unlockedAt, (n) => Number.isFinite(n)),
    hintsShown: pick(p.hintsShown, (n) => Number.isInteger(n) && n >= 0 && n <= 3),
  };
}

export function loadProgress(storage) {
  try {
    return sanitize(JSON.parse(storage.getItem(STORAGE_KEY))) ?? emptyProgress();
  } catch {
    return emptyProgress();
  }
}

export function saveProgress(storage, p) {
  storage.setItem(STORAGE_KEY, JSON.stringify(p));
}

function toB64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64Url(b64) {
  if (!/^[A-Za-z0-9_-]+$/.test(b64)) throw new Error(BAD_CODE);
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(s, (c) => c.charCodeAt(0)));
}

async function checksum(str) {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(str)));
  return [...digest.slice(0, 3)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function exportCode(p) {
  const json = JSON.stringify(p);
  return `BL1-${toB64Url(json)}-${await checksum(json)}`;
}

export async function importCode(code) {
  try {
    const m = /^BL1-([A-Za-z0-9_-]+)-([0-9a-f]{6})$/.exec(String(code).trim());
    if (!m) throw new Error(BAD_CODE);
    const json = fromB64Url(m[1]);
    if ((await checksum(json)) !== m[2]) throw new Error(BAD_CODE);
    const p = sanitize(JSON.parse(json));
    if (!p) throw new Error(BAD_CODE);
    return p;
  } catch {
    throw new Error(BAD_CODE);
  }
}

export function mergeProgress(a, b) {
  const out = sanitize(a) ?? emptyProgress();
  const incoming = sanitize(b) ?? emptyProgress();
  const has = Object.hasOwn;
  for (const [id, ans] of Object.entries(incoming.solved)) {
    if (!has(out.solved, id)) out.solved[id] = ans;
  }
  for (const [id, t] of Object.entries(incoming.unlockedAt)) {
    out.unlockedAt[id] = has(out.unlockedAt, id) ? Math.min(out.unlockedAt[id], t) : t;
  }
  for (const [id, n] of Object.entries(incoming.hintsShown)) {
    out.hintsShown[id] = Math.max(has(out.hintsShown, id) ? out.hintsShown[id] : 0, n);
  }
  return out;
}
