// The lock graph: which puzzles are visible, solving them, and hints.
// Functions over (hunt, progress); nothing here touches the page. keys is a Map of
// saved keys (see keys.js), which openAll and trySolve keep up to date.

import { normalizeAnswer, combineAnswers, openLockSaving } from "./crypto.js?v=3";

function copy(p) {
  return { v: 1, solved: { ...p.solved }, unlockedAt: { ...p.unlockedAt }, hintsShown: { ...p.hintsShown } };
}

export function ensureStarted(hunt, progress, now) {
  if (Object.hasOwn(progress.unlockedAt, hunt.start)) return progress;
  const p = copy(progress);
  p.unlockedAt[hunt.start] = now;
  return p;
}

async function openAndKeep(hunt, id, answer, keys) {
  const got = await openLockSaving(hunt.locks[id], answer, keys.get(id));
  if (!got) return null;
  keys.set(id, got.saved);
  return got.payload;
}

function isRevealed(opened, id) {
  for (const payload of opened.values()) {
    if ((payload.reveals ?? []).includes(id)) return true;
  }
  return false;
}

// Open every meta-lock whose source locks are all solved, repeating so
// meta-locks can chain. Mutates opened, progress and keys; returns new ids.
async function openMetaLocks(hunt, opened, progress, now, keys) {
  const added = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const [id, lock] of Object.entries(hunt.locks)) {
      if (!lock.answerFrom || opened.has(id)) continue;
      if (!lock.answerFrom.every((src) => opened.has(src))) continue;
      const key = combineAnswers(lock.answerFrom.map((src) => progress.solved[src]));
      const payload = await openAndKeep(hunt, id, key, keys);
      if (!payload) continue;
      opened.set(id, payload);
      progress.solved[id] = key;
      if (!Object.hasOwn(progress.unlockedAt, id)) progress.unlockedAt[id] = now;
      added.push(id);
      changed = true;
    }
  }
  return added;
}

export async function openAll(hunt, progress, now = Date.now(), keys = new Map()) {
  const p = copy(progress);
  const opened = new Map([[hunt.start, hunt.startPayload]]);
  const entries = Object.entries(progress.solved);
  const payloads = await Promise.all(entries.map(([id, answer]) => {
    const lock = Object.hasOwn(hunt.locks, id) ? hunt.locks[id] : null;
    return lock && !lock.answerFrom ? openAndKeep(hunt, id, answer, keys) : null;
  }));
  entries.forEach(([id], i) => {
    if (payloads[i]) opened.set(id, payloads[i]);
    else delete p.solved[id];
  });
  await openMetaLocks(hunt, opened, p, now, keys);
  for (const id of [...keys.keys()]) if (!opened.has(id)) keys.delete(id);
  return { opened, progress: p };
}

export function visibleLocks(hunt, opened, progress, now) {
  const list = [];
  const seen = new Set([hunt.start]);
  const queue = [hunt.start];
  const visit = () => {
    while (queue.length) {
      const parent = queue.shift();
      for (const id of opened.get(parent)?.reveals ?? []) {
        if (seen.has(id)) continue;
        seen.add(id);
        list.push(entryFor(hunt, opened, id, parent, now));
        if (opened.has(id)) queue.push(id);
      }
    }
  };
  visit();
  // Meta-locks aren't revealed by a parent; they appear once opened.
  let added = true;
  while (added) {
    added = false;
    for (const id of Object.keys(hunt.locks)) {
      if (seen.has(id) || !hunt.locks[id].answerFrom || !opened.has(id)) continue;
      seen.add(id);
      list.push(entryFor(hunt, opened, id, null, now));
      queue.push(id);
      added = true;
    }
    visit();
  }
  return list;
}

function entryFor(hunt, opened, id, parent, now) {
  if (opened.has(id)) return { id, parent, state: "open" };
  const notBefore = hunt.locks[id]?.notBefore ? Date.parse(hunt.locks[id].notBefore) : NaN;
  if (notBefore > now) return { id, parent, state: "waiting", opensAt: notBefore };
  return { id, parent, state: "locked" };
}

export async function trySolve(hunt, progress, opened, lockId, rawAnswer, now, keys = new Map()) {
  const fail = { ok: false, progress, opened, newlyOpened: [] };
  const lock = hunt.locks[lockId];
  if (!lock || lock.answerFrom) return fail;
  if (opened.has(lockId)) return { ok: true, progress, opened, newlyOpened: [] };
  if (!isRevealed(opened, lockId)) return fail;
  const notBefore = lock.notBefore ? Date.parse(lock.notBefore) : NaN;
  if (notBefore > now) return fail;
  const answer = normalizeAnswer(rawAnswer);
  if (!answer) return fail;
  const payload = await openAndKeep(hunt, lockId, answer, keys);
  if (!payload) return fail;
  const p = copy(progress);
  const o = new Map(opened);
  o.set(lockId, payload);
  p.solved[lockId] = answer;
  p.unlockedAt[lockId] = now;
  const meta = await openMetaLocks(hunt, o, p, now, keys);
  return { ok: true, progress: p, opened: o, newlyOpened: [lockId, ...meta] };
}

export function revealHint(progress, lockId, hints, visibleSince, settings, now) {
  const shown = Object.hasOwn(progress.hintsShown, lockId) ? progress.hintsShown[lockId] : 0;
  const max = Math.min(3, hints.length);
  if (shown >= max) return { progress, shown };
  if (shown === max - 1 && max === 3) {
    const availableAt = visibleSince + (settings?.lastHintDelayMinutes ?? 0) * 60000;
    if (now < availableAt) return { progress, shown, nextAvailableAt: availableAt };
  }
  const p = copy(progress);
  p.hintsShown[lockId] = shown + 1;
  return { progress: p, shown: shown + 1 };
}

// An open entry is settled once nothing it revealed is still locked: a stop as
// soon as it's solved, a chapter after its last stop, one of Dale's pages after
// its correction.
export function isSettled(payload, opened) {
  return (payload.reveals ?? []).every((id) => opened.has(id));
}

// The solved question to show on an open entry, or null: the payload its answer
// opened, with the answer (solvedBy) and any reaction to it (verdict). It stays
// where the question was asked: on the page, when the page asks just one question, or on
// the stop itself, when a chapter has several.
export function lockedAnswer(id, opened) {
  const reveals = opened.get(id)?.reveals ?? [];
  const solved = (lock) => (opened.get(lock)?.solvedBy ? opened.get(lock) : null);
  if (reveals.length === 1) return solved(reveals[0]);
  for (const parent of opened.values()) {
    const siblings = parent.reveals ?? [];
    if (siblings.length > 1 && siblings.includes(id)) return solved(id);
  }
  return null;
}

// Split the entries, in page order, into chapters. The first group is whatever
// follows the start entry; a new one begins at each entry that a page's single
// question opened and that leads on to more locks.
export function groupByChapter(entries, opened) {
  const groups = [[]];
  for (const e of entries) {
    const leadsOn = e.state === "open" && (opened.get(e.id)?.reveals ?? []).length > 0;
    if (leadsOn && (opened.get(e.parent)?.reveals ?? []).length === 1) groups.push([]);
    groups.at(-1).push(e);
  }
  return groups;
}
