// The arithmetic behind the on-screen cipher wheel. It turns like the paper
// one in Dale's field book, and knows no more than that one does: nothing here
// holds the date, the message or its answer.

export const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const STEP = 360 / LETTERS.length;

const wrap = (n) => ((n % 26) + 26) % 26;

// Which date (1 to 26) the inner A is nearest, for a ring turned this far.
export const settingAt = (degrees) => wrap(Math.round(degrees / STEP)) + 1;

// The inner letter lying against an outer letter at this setting.
export const letterInside = (outer, setting) => LETTERS[wrap(LETTERS.indexOf(outer) - (setting - 1))];

// How far a finger moved round the center, taking the short way.
export const dragAngle = (from, to) => ((((to - from + 180) % 360) + 360) % 360) - 180;
