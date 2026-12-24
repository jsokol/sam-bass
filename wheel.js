// Dale's cipher wheel, on screen: the drawing from his field book with the
// small ring already pinned to the big one.
import { LETTERS, STEP, settingAt, letterInside, dragAngle } from "./lib/wheel.js";

const INK = "#2b2118", LINE = "#3d3a52", PAPER = "#fbf7ec";
const letters = [...LETTERS];

const ring = (r, marks, size) => marks.map((s, k) =>
  `<text transform="rotate(${k * STEP}) translate(0 ${-r})" font-size="${size}">${s}</text>`).join("");
const ticks = (r1, r2) => letters.map((_, k) =>
  `<line transform="rotate(${(k + 0.5) * STEP})" y1="${-r1}" y2="${-r2}"/>`).join("");

const holder = document.getElementById("wheel");
holder.innerHTML = `<svg viewBox="-200 -200 400 400" font-family="American Typewriter, Courier New, monospace" fill="${INK}" text-anchor="middle" dominant-baseline="central">
  <circle r="198" fill="${PAPER}" stroke="${INK}" stroke-width="1.2"/>
  <g fill="none" stroke="${LINE}" stroke-width="0.8"><circle r="165"/>${ticks(136, 198)}</g>
  <g font-weight="700">${ring(181, letters, 22)}</g>
  <g>${ring(151, letters.map((_, k) => k + 1), 14)}</g>
  <g class="inner" tabindex="0" role="slider" aria-label="Inner ring" aria-valuemin="1" aria-valuemax="26">
    <circle class="disc" r="136" fill="${PAPER}" stroke="${INK}" stroke-width="1.6"/>
    <g fill="none" stroke="${LINE}" stroke-width="0.8"><circle r="100"/>${ticks(100, 135)}</g>
    <g font-weight="700">${ring(117, letters, 20)}</g>
    <path d="M0 -94 L-8 -78 L8 -78 Z" fill="#b3261e"/>
    <text y="-60" font-size="13">set A</text><text y="-43" font-size="13">on the date</text>
    <circle r="3.5"/>
  </g>
</svg>`;

const svg = holder.querySelector("svg");
const inner = holder.querySelector(".inner");
const label = document.getElementById("setting");
const pairs = document.getElementById("pairs");
let turned = 0; // degrees, clockwise; keeps counting past a full turn so it never spins back
let last = null; // the finger's angle while dragging

function show() {
  inner.style.transform = `rotate(${turned}deg)`;
  const n = settingAt(turned);
  if (inner.getAttribute("aria-valuenow") === String(n)) return;
  inner.setAttribute("aria-valuenow", n);
  inner.setAttribute("aria-valuetext", `A on ${n}`);
  label.textContent = `A is on ${n}`;
  pairs.textContent = "Outer letter, then inner letter: " + letters.map((c) => `${c}, ${letterInside(c, n)}`).join("; ");
}

function turnBy(steps) {
  turned = (Math.round(turned / STEP) + steps) * STEP;
  show();
}

const angleOf = (e) => {
  const box = svg.getBoundingClientRect();
  return Math.atan2(e.clientY - box.top - box.height / 2, e.clientX - box.left - box.width / 2) * 180 / Math.PI;
};

inner.addEventListener("pointerdown", (e) => {
  if (e.button) return;
  last = angleOf(e);
  inner.setPointerCapture(e.pointerId);
  inner.classList.add("held");
});
inner.addEventListener("pointermove", (e) => {
  if (last === null) return;
  const now = angleOf(e);
  turned += dragAngle(last, now);
  last = now;
  show();
});
for (const end of ["pointerup", "pointercancel"]) {
  inner.addEventListener(end, () => {
    if (last === null) return;
    last = null;
    inner.classList.remove("held");
    turnBy(0); // click into place
  });
}
inner.addEventListener("keydown", (e) => {
  const steps = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, Home: 1 - settingAt(turned), End: 26 - settingAt(turned) }[e.key];
  if (steps === undefined) return;
  e.preventDefault();
  turnBy(steps);
});
document.getElementById("back").addEventListener("click", () => turnBy(-1));
document.getElementById("forward").addEventListener("click", () => turnBy(1));
show();
