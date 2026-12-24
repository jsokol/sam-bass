import { loadProgress, saveProgress, exportCode, importCode, mergeProgress, emptyProgress } from "./lib/progress.js";
import { ensureStarted, openAll, visibleLocks, trySolve, revealHint, isSettled, lockedAnswer, groupByChapter } from "./lib/engine.js?v=3";
import { loadKeys, saveKeys } from "./lib/keys.js";
import { nextRefreshDelay, createQueue } from "./lib/schedule.js";
import { counterFor, countUrl, reportMilestones } from "./lib/stats.js";

const LOCK_SVG = '<svg viewBox="0 0 22 26" aria-hidden="true"><path d="M5 11V7a6 6 0 0 1 12 0v4" fill="none" stroke="currentColor" stroke-width="2.5"/><rect x="1.5" y="11" width="19" height="13.5" rx="1.5" fill="currentColor"/></svg>';

const els = {
  entries: document.getElementById("entries"),
  title: document.getElementById("hunt-title"),
  copy: document.getElementById("copy-code"),
  codeBox: document.getElementById("code-out-box"),
  codeOut: document.getElementById("code-out"),
  showLoad: document.getElementById("show-load"),
  loadForm: document.getElementById("load-form"),
  loadInput: document.getElementById("load-input"),
  loadFeedback: document.getElementById("load-feedback"),
  reset: document.getElementById("reset"),
};

let hunt;
// GoatCounter site name, or null when counting is off (see lib/stats.js).
let counter = null;
let progress;
let opened;
// Keys of the locks opened on this device, so a return visit is quick.
let keys = new Map();
let refreshTimer;
let deadlines = [];
// Finished chapters the player has unfolded; they stay open across redraws.
const unfolded = new Set();
// The chapter the last solve finished. It stays open until the next solve, so
// the player sees the reaction to their answer before it folds.
let justFinished = null;
// Every change to progress runs through this queue, so two quick actions
// (a solve and a code import, say) can never overwrite each other.
const enqueue = createQueue();

function sendCount(path, event) {
  if (!counter) return;
  // GoatCounter's documented no-JavaScript method: a 1x1 image request.
  const img = new Image();
  img.referrerPolicy = "no-referrer";
  img.src = countUrl(counter, path, { event });
}

function persist() {
  saveProgress(localStorage, progress);
  saveKeys(localStorage, keys);
}

function fmtTime(ms) {
  return new Date(ms).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// What a stop wants: where to go and what to type. Set by the entry that revealed it.
function promptFor(entry) {
  const parent = entry.parent && opened.get(entry.parent);
  return parent?.prompts?.[entry.id] ?? null;
}

function labelFor(entry) {
  const parent = entry.parent && opened.get(entry.parent);
  return parent?.labels?.[entry.id] ?? "A locked entry";
}

// True when this redraw is the one that settles the entry, so the stamp lands now.
function justSettled(id, fresh) {
  return fresh.has(id) || (opened.get(id).reveals ?? []).some((r) => fresh.has(r));
}

function renderOpen(id, payload, fresh) {
  const sec = document.createElement("section");
  sec.className = "entry open";
  sec.id = `entry-${id}`;
  if (id !== hunt.start && isSettled(payload, opened)) {
    sec.classList.add("has-stamp");
    const stamp = document.createElement("div");
    stamp.className = "stamp" + (fresh ? " fresh" : "");
    stamp.textContent = "Settled";
    sec.appendChild(stamp);
  }
  const h = document.createElement("h2");
  h.textContent = payload.title ?? "";
  sec.appendChild(h);
  const body = document.createElement("div");
  body.innerHTML = payload.body ?? "";
  sec.appendChild(body);
  const solved = lockedAnswer(id, opened);
  if (solved) {
    const p = document.createElement("p");
    p.id = `answered-${id}`;
    p.className = "locked-answer";
    p.innerHTML = `${LOCK_SVG}<span>Your answer</span> <strong></strong>`;
    p.querySelector("strong").textContent = solved.solvedBy;
    sec.appendChild(p);
    if (solved.verdict) {
      const said = document.createElement("div");
      said.className = "verdict";
      said.innerHTML = solved.verdict;
      sec.appendChild(said);
    }
  }
  return sec;
}

function renderHints(entry) {
  const parent = opened.get(entry.parent);
  const hints = parent?.hints?.[entry.id];
  if (!hints?.length) return null;
  const wrap = document.createElement("div");
  wrap.className = "hints";
  const shown = progress.hintsShown[entry.id] ?? 0;
  if (shown) {
    const ol = document.createElement("ol");
    for (const text of hints.slice(0, shown)) {
      const li = document.createElement("li");
      li.textContent = text;
      ol.appendChild(li);
    }
    wrap.appendChild(ol);
  }
  if (shown < hints.length) {
    const visibleSince = progress.unlockedAt[entry.parent] ?? Date.now();
    const probe = revealHint(progress, entry.id, hints, visibleSince, hunt.settings, Date.now());
    if (probe.nextAvailableAt) {
      const p = document.createElement("p");
      p.className = "hint-wait";
      p.textContent = `The last hint opens at ${fmtTime(probe.nextAvailableAt)}.`;
      wrap.appendChild(p);
      deadlines.push(probe.nextAvailableAt);
    } else {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quiet";
      btn.textContent = `Show hint ${shown + 1} of ${hints.length}`;
      btn.addEventListener("click", () => enqueue(async () => {
        const r = revealHint(progress, entry.id, hints, visibleSince, hunt.settings, Date.now());
        progress = r.progress;
        persist();
        render({ focus: `entry-${entry.id}` });
      }));
      wrap.appendChild(btn);
    }
  }
  return wrap;
}


function renderLocked(entry) {
  const sec = document.createElement("section");
  sec.className = "entry locked";
  sec.id = `entry-${entry.id}`;
  const label = document.createElement("div");
  label.className = "lock-label";
  label.innerHTML = LOCK_SVG;
  label.append(labelFor(entry));
  sec.appendChild(label);
  const promptHTML = promptFor(entry);
  if (promptHTML) {
    const what = document.createElement("p");
    what.className = "lock-prompt";
    what.innerHTML = promptHTML; // from the hunt's own encrypted payload, like entry bodies
    sec.appendChild(what);
  }

  if (entry.state === "waiting") {
    const p = document.createElement("p");
    p.className = "waiting";
    p.textContent = `This entry opens on ${fmtTime(entry.opensAt)}.`;
    sec.appendChild(p);
    deadlines.push(entry.opensAt);
    return sec;
  }

  const form = document.createElement("form");
  form.className = "answer";
  const inputId = `answer-${entry.id}`;
  form.innerHTML = `<label for="${inputId}">Your answer</label>`;
  const input = document.createElement("input");
  input.id = inputId;
  input.autocomplete = "off";
  input.autocapitalize = "characters";
  input.spellcheck = false;
  input.setAttribute("autocorrect", "off");
  form.querySelector("label").appendChild(input);
  const btn = document.createElement("button");
  btn.type = "submit";
  btn.textContent = "Try this answer";
  const feedback = document.createElement("p");
  feedback.className = "feedback";
  feedback.setAttribute("role", "status");
  form.append(btn, feedback);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!input.value.trim()) {
      feedback.textContent = "Type an answer first.";
      return;
    }
    btn.disabled = true;
    btn.textContent = "Checking…";
    const typed = input.value;
    await enqueue(async () => {
      const r = await trySolve(hunt, progress, opened, entry.id, typed, Date.now(), keys);
      if (r.ok) {
        progress = r.progress;
        opened = r.opened;
        persist();
        if (counter) reportMilestones(r.newlyOpened, localStorage, (path) => sendCount(path, true));
        render({ fresh: new Set(r.newlyOpened), focus: `entry-${r.newlyOpened.at(-1) ?? entry.id}` });
      } else {
        btn.disabled = false;
        btn.textContent = "Try this answer";
        feedback.textContent = "Not quite. Check your spelling, or take a hint.";
        input.select();
      }
    });
  });
  sec.appendChild(form);
  const hints = renderHints(entry);
  if (hints) sec.appendChild(hints);
  return sec;
}

// A finished chapter folds down to its title line. The title and stamp move
// from its first entry into the line, and a tap opens the rest.
function fold(id, sections) {
  const box = document.createElement("details");
  box.className = "chapter";
  box.open = unfolded.has(id) || justFinished === id;
  const line = document.createElement("summary");
  const [first] = sections;
  line.append(first.querySelector("h2"));
  const stamp = first.querySelector(".stamp");
  if (stamp) line.append(stamp);
  first.classList.remove("has-stamp");
  box.append(line, ...sections);
  // A click runs before the box changes, so box.open is still the old state.
  line.addEventListener("click", () => {
    if (box.open) unfolded.delete(id);
    else unfolded.add(id);
    if (justFinished === id) justFinished = null;
  });
  return box;
}

function render({ fresh = new Set(), focus } = {}) {
  clearTimeout(refreshTimer);
  deadlines = [];
  // Keep anything half-typed in the answer boxes across a redraw.
  const typed = new Map([...els.entries.querySelectorAll("form.answer input")].map((i) => [i.id, i.value]));
  const frag = document.createDocumentFragment();
  // Show entries in the order they appeared, so each chapter's stops sit
  // under it rather than after every later chapter. An entry appears when
  // the entry that reveals it opens; a meta-lock appears when it opens. The
  // sort is stable, so entries that appeared together keep the engine's order.
  const when = (e) => progress.unlockedAt[e.parent ?? e.id] ?? 0;
  const entries = visibleLocks(hunt, opened, progress, Date.now()).sort((a, b) => when(a) - when(b));
  const draw = (e) => (e.state === "open" ? renderOpen(e.id, opened.get(e.id), justSettled(e.id, fresh)) : renderLocked(e));
  const chapters = groupByChapter(entries, opened);
  chapters[0].unshift({ id: hunt.start, state: "open" });
  let block = "start";
  if (fresh.size) {
    const [next] = chapters.at(-1);
    const opensChapter = chapters.length > 1 && fresh.has(next.id);
    justFinished = opensChapter ? chapters.at(-2)[0].id : null;
    if (opensChapter) {
      focus = `answered-${next.parent}`;
      block = "center";
    }
  }
  chapters.forEach((chapter, i) => {
    const sections = chapter.map(draw);
    const finished = i < chapters.length - 1 && chapter.every((e) => e.state === "open");
    if (finished) frag.append(fold(chapter[0].id, sections));
    else frag.append(...sections);
  });
  els.entries.replaceChildren(frag);
  for (const [id, value] of typed) {
    const input = document.getElementById(id);
    if (input && value) input.value = value;
  }
  const delay = nextRefreshDelay(deadlines, Date.now());
  if (delay !== null) refreshTimer = setTimeout(() => enqueue(async () => render()), delay);
  if (focus) {
    const target = document.getElementById(focus);
    const motion = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    target?.scrollIntoView({ behavior: motion, block });
  }
}

async function reopen() {
  progress = ensureStarted(hunt, progress, Date.now());
  ({ opened, progress } = await openAll(hunt, progress, Date.now(), keys));
  persist();
  render();
}

els.copy.addEventListener("click", async () => {
  const code = await exportCode(progress);
  els.codeOut.textContent = code;
  els.codeBox.hidden = false;
  try {
    await navigator.clipboard.writeText(code);
    els.copy.textContent = "Progress code copied";
  } catch {
    els.copy.textContent = "Copy the code below";
    getSelection().selectAllChildren(els.codeOut);
  }
});

els.showLoad.addEventListener("click", () => {
  els.loadForm.hidden = !els.loadForm.hidden;
  if (!els.loadForm.hidden) els.loadInput.focus();
});

els.loadForm.addEventListener("submit", (ev) => {
  ev.preventDefault();
  enqueue(async () => {
    let incoming;
    try {
      incoming = await importCode(els.loadInput.value);
    } catch (err) {
      els.loadFeedback.textContent = `${err.message}. Copy the whole code, starting with BL1-, and try again.`;
      return;
    }
    els.loadFeedback.textContent = "Loading…";
    progress = mergeProgress(progress, incoming);
    await reopen();
    els.loadFeedback.textContent = "Progress code loaded.";
    els.loadInput.value = "";
  });
});

els.reset.addEventListener("click", async () => {
  if (!confirm("Erase all progress on this device? Copy your progress code first if you want to keep it.")) return;
  await enqueue(async () => {
    progress = emptyProgress();
    await reopen();
  });
  scrollTo({ top: 0 });
});

try {
  const res = await fetch("data/hunt.enc.json", { cache: "no-cache" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  hunt = await res.json();
  els.title.textContent = hunt.title;
  document.title = hunt.title;
  counter = counterFor(hunt.settings?.goatcounter, location.hostname);
  sendCount("/", false);
  progress = loadProgress(localStorage);
  keys = loadKeys(localStorage);
  await enqueue(reopen);
} catch (err) {
  els.entries.innerHTML = '<p class="status">The ledger could not be loaded. Check your connection and reload the page.</p>';
  console.error(err);
}
