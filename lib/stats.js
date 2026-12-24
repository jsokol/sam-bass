// Anonymous play counts through GoatCounter (no cookies, no personal data).
// The site sends a page visit on load and, once per device, "solved-<lock id>"
// when a lock opens. Answers, names and progress codes are never sent.
// Counting is off unless the hunt file sets settings.goatcounter.

export const REPORTED_KEY = "bassLedger.reported.v1";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

// The GoatCounter site name to count under, or null when counting is off.
export function counterFor(code, hostname) {
  if (typeof code !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/i.test(code)) return null;
  const host = String(hostname ?? "").toLowerCase();
  if (LOCAL_HOSTS.has(host) || host.endsWith(".localhost")) return null;
  return code;
}

// GoatCounter's no-JavaScript count address: a plain GET with the path.
export function countUrl(code, path, { event = false, rnd = Math.random().toString(36).slice(2) } = {}) {
  const url = new URL(`https://${code}.goatcounter.com/count`);
  url.searchParams.set("p", path);
  if (event) url.searchParams.set("e", "true");
  url.searchParams.set("rnd", rnd);
  return url.href;
}

function loadReported(storage) {
  try {
    const list = JSON.parse(storage.getItem(REPORTED_KEY));
    return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// Report each lock id this device hasn't reported before. Never throws.
export function reportMilestones(ids, storage, send) {
  const done = loadReported(storage);
  for (const id of ids) {
    if (done.includes(id)) continue;
    try {
      send(`solved-${id}`);
    } catch {
      // Offline or blocked: skip it; the game goes on.
    }
    done.push(id);
  }
  try {
    storage.setItem(REPORTED_KEY, JSON.stringify(done));
  } catch {
    // Storage full or blocked: at worst a milestone is counted again later.
  }
}
