// The keys of locks already opened on this device, so coming back doesn't
// repeat the slow work of turning every answer into its key. Kept apart from
// progress, so they never end up in a progress code. Losing them costs only time.

export const KEYS_STORAGE = "bassLedger.keys.v1";

// Map of lock id -> { salt, answer, key }, as openLockSaving returns it.
export function loadKeys(storage) {
  try {
    const good = (k) => ["salt", "answer", "key"].every((f) => typeof k?.[f] === "string");
    return new Map(Object.entries(JSON.parse(storage.getItem(KEYS_STORAGE)) ?? {}).filter(([, k]) => good(k)));
  } catch {
    return new Map();
  }
}

export function saveKeys(storage, keys) {
  try {
    storage.setItem(KEYS_STORAGE, JSON.stringify(Object.fromEntries(keys)));
  } catch {
    // Storage full or blocked: the next visit is slower, nothing else.
  }
}
