"use strict";
// Catppuccin Mocha, so herdquest sits next to btop without a colour clash.
// Everything downstream works in packed 0xRRGGBB ints; hex() is the only
// place strings appear.

const hex = (s) => parseInt(s.slice(1), 16);

const C = {
  crust: hex("#11111b"),
  mantle: hex("#181825"),
  base: hex("#1e1e2e"),
  surface0: hex("#313244"),
  surface1: hex("#45475a"),
  surface2: hex("#585b70"),
  overlay0: hex("#6c7086"),
  overlay1: hex("#7f849c"),
  overlay2: hex("#9399b2"),
  subtext0: hex("#a6adc8"),
  subtext1: hex("#bac2de"),
  text: hex("#cdd6f4"),
  lavender: hex("#b4befe"),
  blue: hex("#89b4fa"),
  sapphire: hex("#74c7ec"),
  sky: hex("#89dceb"),
  teal: hex("#94e2d5"),
  green: hex("#a6e3a1"),
  yellow: hex("#f9e2af"),
  peach: hex("#fab387"),
  maroon: hex("#eba0ac"),
  red: hex("#f38ba8"),
  mauve: hex("#cba6f7"),
  pink: hex("#f5c2e7"),
  flamingo: hex("#f2cdcd"),
  rosewater: hex("#f5e0dc"),
  white: hex("#ffffff"),
  black: hex("#000000"),
};

// One colour per agent state. Peach for working matches the $spin token
// the herdr-spinner plugin shows in the Herdr sidebar, so the two views agree.
const STATE = {
  working: { fg: C.peach, glyph: "◆", label: "working" },
  done: { fg: C.green, glyph: "✓", label: "done" },
  blocked: { fg: C.red, glyph: "⚠", label: "blocked" },
  idle: { fg: C.overlay1, glyph: "○", label: "idle" },
  unknown: { fg: C.surface2, glyph: "◇", label: "unknown" },
};
const STATE_ORDER = ["blocked", "working", "done", "idle", "unknown"];
// Everything else is noise on the field until you ask for it with --all.
const VISIBLE_DEFAULT = ["blocked", "working", "done"];

// One field, one palette. The chrome stays catppuccin; the map does not.
//
// v0.5 used a bright saturated cartoon green. Under per-pixel noise that read
// as candy floss, and with the noise gone it read as a screensaver. An
// old-school overworld is sober: a short, desaturated ground ramp that sits
// back, so the only saturated things on screen are the ones you are meant to
// look at - heroes, tents, chests, and the red of an agent that needs you.
const FIELD = {
  grass: [0x54803e, 0x5f8e46, 0x496f36, 0x699a4e, 0x3e6130],
  grassHi: 0x7aab5c,
  grassLo: 0x35552a,
  dirt: [0x8f6f49, 0x816341, 0x715638],
  dirtHi: 0xa07d53,
  dirtEdge: 0x4f3c26,
  water: [0x2a5f8e, 0x3878a8, 0x4e93c2],
  waterDeep: 0x1f4a71,
  foam: 0xa8d4ea,
  leaf: 0x33702e, leafHi: 0x5d9a4a, leafLo: 0x21501f,
  trunk: 0x6b4a2f, trunkLo: 0x453020,
  stone: 0x81837f, stoneLo: 0x4e5049,
  straw: 0xd8ba63, strawLo: 0xa2853c,
  sand: 0xc4ab7c, sandLo: 0x9c8558,
  // Cliff rock, warm rather than grey, so it sits with the dirt roads.
  rock: { hi: 0x8e8271, mid: 0x6f6555, lo: 0x50483c },
  bridge: { deck: 0x9c7148, gap: 0x6f4d2f, rail: 0x543a23 },
  outline: 0x141f0e,
  shadow: 0x12200d,
};

// Camp pennant colour per repo. Hashed, so a repo keeps its flag.
const CAMP_COLORS = [
  { cloth: 0x3f7fe0, shade: 0x2b5aa5, pennant: 0xffd35c },
  { cloth: 0xd8443c, shade: 0x9c2f2a, pennant: 0xffe08a },
  { cloth: 0x3fa85a, shade: 0x2a7740, pennant: 0xfff0a0 },
  { cloth: 0x8b5fd0, shade: 0x60419a, pennant: 0xffd35c },
  { cloth: 0xe0902f, shade: 0xa26620, pennant: 0xfff3c0 },
  { cloth: 0x2fa8a0, shade: 0x1f7873, pennant: 0xffe08a },
  { cloth: 0xd9c04a, shade: 0x9d8a30, pennant: 0xfffbe0 },
  { cloth: 0xe07fb0, shade: 0xa25a80, pennant: 0xfff0a0 },
];

// Tunic sets so two heroes in one camp never read as twins.
const SKINS = [
  { body: 0x3f7fe0, trim: 0x89b4fa, hair: 0x5a3a22, hat: 0x2b5aa5 },
  { body: 0xd8443c, trim: 0xf28b82, hair: 0x2f2a22, hat: 0x9c2f2a },
  { body: 0x3fa85a, trim: 0x8ad79b, hair: 0x4a3728, hat: 0x2a7740 },
  { body: 0x8b5fd0, trim: 0xc4a6f2, hair: 0x2b2140, hat: 0x60419a },
  { body: 0xe0902f, trim: 0xf7c46a, hair: 0x53331c, hat: 0xa26620 },
  { body: 0x2fa8a0, trim: 0x86dcd5, hair: 0x1f3a36, hat: 0x1f7873 },
  { body: 0xd9c04a, trim: 0xf5e69a, hair: 0x4a3a13, hat: 0x9d8a30 },
  { body: 0xe07fb0, trim: 0xf7b8d4, hair: 0x3a1f28, hat: 0xa25a80 },
];

const SKIN_TONES = [0xf6d3b0, 0xe8b58c, 0xcf9166, 0xa86c46, 0x7d4c30];

// FNV-1a. Stable across runs and machines, unlike a random assignment.
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const campColorFor = (name) => CAMP_COLORS[hash(name) % CAMP_COLORS.length];
const skinFor = (name) => {
  const h = hash(name);
  return {
    ...SKINS[h % SKINS.length],
    skin: SKIN_TONES[(h >>> 8) % SKIN_TONES.length],
  };
};

// Blend two packed colours. Used for shading, dithering and fades.
function mix(a, b, t) {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (
    (((ar + (br - ar) * t) | 0) << 16) |
    (((ag + (bg - ag) * t) | 0) << 8) |
    ((ab + (bb - ab) * t) | 0)
  );
}

module.exports = { C, STATE, STATE_ORDER, VISIBLE_DEFAULT, FIELD, CAMP_COLORS, SKINS, hash, campColorFor, skinFor, mix };
