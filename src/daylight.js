"use strict";
// The field runs on your wall clock. Working at 23:00 should look like it.

const { mix } = require("./palette.js");

// [hour, colour, strength]. Interpolated, so the light shifts continuously
// rather than snapping at the top of the hour.
const STOPS = [
  [0.0, 0x16244a, 0.50],
  [4.5, 0x16244a, 0.48],
  [6.0, 0xff8f5a, 0.26],
  [7.5, 0xffe6c0, 0.08],
  [9.0, 0xffffff, 0.00],
  [16.0, 0xffffff, 0.00],
  [18.0, 0xffb070, 0.16],
  [19.5, 0xff7a45, 0.26],
  [21.0, 0x2b3a72, 0.38],
  [22.5, 0x16244a, 0.50],
  [24.0, 0x16244a, 0.50],
];

const PHASES = [
  [5.0, "night"], [7.0, "dawn"], [17.5, "day"], [20.0, "dusk"], [24.0, "night"],
];

function hourOf(date) {
  return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
}

function tintAt(date) {
  const h = hourOf(date);
  let i = 0;
  while (i < STOPS.length - 2 && STOPS[i + 1][0] <= h) i++;
  const [h0, c0, a0] = STOPS[i];
  const [h1, c1, a1] = STOPS[i + 1];
  const t = h1 === h0 ? 0 : (h - h0) / (h1 - h0);
  return { color: mix(c0, c1, t), amount: a0 + (a1 - a0) * t, hour: h };
}

function phaseAt(date) {
  const h = hourOf(date);
  for (const [end, name] of PHASES) if (h < end) return name;
  return "night";
}

// Quantised — colour channels included — so a cached tinted copy of the
// terrain is rebuilt when the light has visibly moved, not on every frame of
// a sunset.
const tintKey = (tint) => {
  const c = tint.color;
  const q = ((c >> 19) << 10) | (((c >> 11) & 31) << 5) | ((c >> 3) & 31);
  return `${q}:${Math.round(tint.amount * 30)}`;
};

// "13:05" / "1305" / "13" -> a Date today at that time, for snapshots.
function parseClock(str, base) {
  const m = /^(\d{1,2})[:.]?(\d{2})?$/.exec(String(str).trim());
  if (!m) return null;
  const d = base ? new Date(base) : new Date();
  d.setHours(Math.min(23, Number(m[1])), Number(m[2] || 0), 0, 0);
  return d;
}

module.exports = { tintAt, phaseAt, tintKey, parseClock, hourOf };
