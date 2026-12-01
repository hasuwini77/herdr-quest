"use strict";
// Pixel art, Secret-of-Mana flavoured. Heroes are 12x18 with a real weapon in
// hand and a drop shadow, because at 8x14 they read as blobs rather than
// people. Every sprite is rows of single-char palette keys resolved at draw
// time against the actor's own colours, so two agents share one drawing and
// never share a tunic.
//
//   .  transparent   k  outline       h  hair        H  headgear
//   s  skin  S  skin shade   e  eye
//   b  tunic  B  tunic shade  t  sleeve/trim
//   l  legs   f  boots
//   w  metal  W  metal edge   o  wood   g  glow/gold  x  white
//   y  straw/yellow  r  fire/red   G  leaf  D  leaf shade  d  stone  v  void

const HERO_W = 12, HERO_H = 18;

// --- heroes ------------------------------------------------------------------

// rows 0-4: headgear, 5-9: face, 10-17: pose.
// Two-tone everything, lit from the upper left: a highlight key and a shade
// key for hair, headgear, tunic, skin and trousers. One flat colour per
// material is what made the first pass read as a paper doll.
const HEADGEAR = {
  knight: [
    ".....gg.....",
    "...kkkkkk...",
    "..kWwwwwwk..",
    ".kWwwwwwwwk.",
    ".kwwssssswk.",
  ],
  mage: [
    ".....kk.....",
    "....kNHk....",
    "..kNNHHHHk..",
    ".kNNHHHHHHk.",
    "kNHHHHHHHHHk",
  ],
  sprite: [
    "...kkkkkk...",
    "..kNHHHHHk..",
    ".kNNHHHHHHk.",
    ".kNHHhhhHHk.",
    ".kHhsssshHk.",
  ],
  ranger: [
    "...kkkkkk...",
    "..kLLhhhhk..",
    ".kHHHHHHHHk.",
    ".kLhhhhhhhk.",
    ".kLhhssshhk.",
  ],
  bard: [
    "...kkkkkk...",
    "..kLLhhhhk..",
    ".kLLhhhhhhk.",
    ".kLhhhhhhhk.",
    ".kLhhssshhk.",
  ],
};
const CLASSES = Object.keys(HEADGEAR);
const CLASS_WEAPON = {
  knight: "sword", mage: "staff", sprite: "staff", ranger: "dagger", bard: "sword",
};

const FACE = [
  ".ksxxxxxxsk.",
  ".ksxessxesk.",
  ".ksssssssSk.",
  "..kssssSSk..",
  "...kssSk....",
];
const FACE_SHUT = [
  ".ksxxxxxxsk.",
  ".kskksskksk.",
  ".ksssssssSk.",
  "..kssssSSk..",
  "...kssSk....",
];

const POSE = {
  stand: [
    "..kTbbbbBk..",
    ".ktTbbbbBtk.",
    ".ksTbbbbBsk.",
    "..kTbbbbBk..",
    "..kBBBBBBk..",
    "..klL..Alk..",
    "..klL..Alk..",
    "..kff..ffk..",
  ],
  walkA: [
    "..kTbbbbBk..",
    ".stTbbbbBts.",
    "..kTbbbbBk..",
    "..kTbbbbBk..",
    "..kBBBBBBk..",
    ".klL....Alk.",
    "klL......Alk",
    "ff........ff",
  ],
  walkB: [
    "..kTbbbbBk..",
    ".ktTbbbbBtk.",
    ".ksTbbbbBsk.",
    "..kTbbbbBk..",
    "..kBBBBBBk..",
    "...klLAl....",
    "...klLAl....",
    "....ffff....",
  ],
  attack: [
    "..kTbbbbBk..",
    ".ktTbbbbBss.",
    ".ksTbbbbBk..",
    "..kTbbbbBk..",
    "..kBBBBBBk..",
    ".klL..Alk...",
    ".klL..Alk...",
    "kff....ffk..",
  ],
  cheer: [
    ".s.kTbbBk.s.",
    ".ttkTbbBktt.",
    "..kTbbbbBk..",
    "..kTbbbbBk..",
    "..kBBBBBBk..",
    "..klL..Alk..",
    "..klL..Alk..",
    "..kff..ffk..",
  ],
  sit: [
    "..kTbbbbBk..",
    ".ktTbbbbBtk.",
    ".ksTbbbbBsk.",
    "..kTbbbbBk..",
    "..kBBBBBBk..",
    ".kllLLAAllk.",
    "..kff..ffk..",
    "............",
  ],
};

function heroSprite(cls, pose, opts = {}) {
  const rows = [];
  rows.push(...(HEADGEAR[cls] || HEADGEAR.ranger));
  rows.push(...(opts.shut ? FACE_SHUT : FACE));
  rows.push(...(POSE[pose] || POSE.stand));
  return rows;
}

// --- weapons + effects -------------------------------------------------------

const WEAPON = {
  sword: [
    "..W..", ".WWw.", ".Www.", ".Www.", ".Www.", ".Www.", ".Www.",
    "kkkkk", "..o..", "..o..", "..k..",
  ],
  staff: [
    ".g.", "gxg", ".g.", ".o.", ".o.", ".o.", ".o.", ".o.", ".o.", ".o.", ".o.", ".k.",
  ],
  dagger: [".W.", ".Ww", ".Ww", ".Ww", "kkk", ".o.", ".k."],
};
// Where the grip sits inside each weapon drawing, so the hand lands on it.
const WEAPON_GRIP = { sword: { x: 2, y: 8 }, staff: { x: 1, y: 7 }, dagger: { x: 1, y: 5 } };

// A crescent that flashes on the strike frame.
const SLASH = [
  "....x",
  "...xX",
  "..xX.",
  ".xX..",
  ".x...",
  ".xX..",
  "..xX.",
  "...xX",
  "....x",
];

// --- props -------------------------------------------------------------------

// The camp: one tent per repo, with a pennant in the repo's own colour.
const TENT = [
  "........gg........",
  ".......kbk........",
  "......kbbbk.......",
  ".....kbbbbbk......",
  "....kbbbbbbbk.....",
  "...kbbbbbbbbbk....",
  "..kbbbbbbbbbbbk...",
  ".kbbbbbBkkkBbbbbk.",
  "kbbbbbbBkvkBbbbbbk",
  "kbbbbbBkvvvkBbbbbk",
  "kbbbbBkvvvvvkBbbbk",
  "kkkkkkkvvvvvkkkkkk",
];

// Working agents beat on this.
// A burlap head with stitched eyes and a bullseye on the chest, so it reads
// as something you hit rather than as a snowman.
const DUMMY = [
  "...kkkk...",
  "..kyyyyk..",
  ".kyyyyyyk.",
  ".kyeyyeyk.",
  ".kyyyyyyk.",
  "..kyyyyk..",
  "kokkookkok",
  "oookookooo",
  "..kyyyyk..",
  ".kyyyyyyk.",
  ".kyrrrryk.",
  ".kyrxxryk.",
  ".kyrrrryk.",
  "..kyyyyk..",
  "...koook..",
  "...koook..",
  "..kkoookk.",
];

const CHEST_SHUT = [
  "...kkkkkkkk...",
  "..kooooooook..",
  ".kowoooooowok.",
  ".kooooooooook.",
  ".kkkkkkkkkkkk.",
  ".kooooooooook.",
  ".kowoooggoowok",
  ".koooooggoook.",
  ".kooooooooook.",
  "..kooooooook..",
  "...kkkkkkkk...",
];

const CHEST_OPEN = [
  "..kooooooook..",
  ".kowoooooowok.",
  ".kkkkkkkkkkkk.",
  "..gyyyyyyyyg..",
  ".kyxyyyyyyxyk.",
  ".kyyyyxxyyyyk.",
  ".koyyyyyyyyok.",
  ".kooooooooook.",
  ".kooooooooook.",
  "..kooooooook..",
  "...kkkkkkkk...",
];

const FIRE = [
  [
    "....y.....", "...yry....", "..yrrry...", "..yrrrry..",
    "...rrrr...", "..rrrrrr..", ".koorrook.", "kooooooook", "kkkkkkkkkk",
  ],
  [
    ".....y....", "....yry...", "...yrry...", "..yrrrry..",
    "..rrrrrr..", "..rrrrrr..", ".koorrook.", "kooooooook", "kkkkkkkkkk",
  ],
  [
    "....y.....", "....yy....", "..yyrry...", "...yrrry..",
    "...rrrr...", "..rrrrr...", ".koorrook.", "kooooooook", "kkkkkkkkkk",
  ],
];

const TREE = [
  ".....kkkk.....",
  "...kkggggkk...",
  "..kgggggGGGk..",
  ".kggggGGGGGDk.",
  ".kgggGGGGGGDk.",
  "kgggGGGGGGGDDk",
  "kggGGGGGGGGDDk",
  "kgGGGGGGGGGDDk",
  "kGGGGGGGGGGDDk",
  ".kGGGGGGGGDDk.",
  ".kGGGGGGGGDDk.",
  "..kGGGGGGDDk..",
  "...kkGGGGkk...",
  ".....kkkk.....",
  "......koo.....",
  "......koo.....",
  "......koo.....",
  ".....kooOk....",
  "....kooooOk...",
  "...kkkkkkkk...",
];

// A 20px canopy doesn't fit between two ranks of camps, so most of the wood
// on the field is this one.
const TREE_SMALL = [
  "...kkkk...",
  ".kkggggkk.",
  "kgggGGGGDk",
  "kggGGGGGDk",
  "kgGGGGGGDk",
  "kGGGGGGGDk",
  ".kGGGGGDk.",
  "..kkGGkk..",
  "....koo...",
  "....koo...",
  "...kooOk..",
  "..kooooOk.",
  "..kkkkkkk.",
];

const BUSH = [
  "...kkkk...",
  ".kkggggkk.",
  "kgggGGGGDk",
  "kggGGGGGDk",
  "kGGGGGGDDk",
  ".kGGGGDDk.",
  "..kkkkkk..",
];

const ROCK = [
  "..kkkk..",
  ".kddddk.",
  "kddddDDk",
  "kdddDDDk",
  ".kkkkkk.",
];

// Two frames so the surface glints.
const POND = [
  [
    "....kkkkkk....",
    "..kkQQQQQQkk..",
    ".kQQqqqqqqQQk.",
    "kQqqqxqqqqqqQk",
    ".kQqqqqqqxqQk.",
    "..kkQqqqqQkk..",
    "....kkkkkk....",
  ],
  [
    "....kkkkkk....",
    "..kkQQQQQQkk..",
    ".kQQqqqqqqQQk.",
    "kQqqqqqqxqqqQk",
    ".kQqxqqqqqqQk.",
    "..kkQqqqqQkk..",
    "....kkkkkk....",
  ],
];

const FLOWER = [".k.", "krk", "rxr", "krk", ".G.", ".G."];
const GRASS_TUFT = ["g.g.", "gGgG"];

const DECOR = { tree: TREE, treeSmall: TREE_SMALL, bush: BUSH, rock: ROCK, flower: FLOWER, tuft: GRASS_TUFT, pond: POND[0] };

// --- bubbles + markers -------------------------------------------------------

const BUBBLE_ALERT = [
  "..kkkkk..",
  ".kwwwwwk.",
  "kwwwrwwwk",
  "kwwwrwwwk",
  "kwwwrwwwk",
  "kwwwrwwwk",
  "kwwwwwwwk",
  "kwwwrwwwk",
  ".kwwwwwk.",
  "..kkkkk..",
  "...kk....",
  "...k.....",
];

const BUBBLE_SLEEP = [
  "..kkkkk..",
  ".kwwwwwk.",
  "kwgggggwk",
  "kwww..gwk",
  "kww.gwwwk",
  "kwgggggwk",
  ".kwwwwwk.",
  "..kkkkk..",
  "...kk....",
];

const CROWN = ["y.y.y.y", "yyyyyyy", "yYYYYYy", ".kkkkk."];

// --- resolve + blit ----------------------------------------------------------

function blit(scr, rows, pal, x, py, opts = {}) {
  const flip = !!opts.flip;
  const clip = opts.clip;
  const mix = opts.mix;
  const tint = opts.tint;      // [colour, amount]
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const w = row.length;
    for (let c = 0; c < w; c++) {
      const chr = row[flip ? w - 1 - c : c];
      if (chr === ".") continue;
      let col = pal[chr];
      if (col === undefined || col === null) continue;
      if (tint && mix) col = mix(col, tint[0], tint[1]);
      const px = x + c, ppy = py + r;
      if (clip && (px < clip.x0 || px >= clip.x1 || ppy < clip.y0 || ppy >= clip.y1)) continue;
      scr.px(px, ppy, col);
    }
  }
}

const spriteW = (rows) => rows.reduce((m, r) => Math.max(m, r.length), 0);

module.exports = {
  HERO_W, HERO_H, CLASSES, CLASS_WEAPON, HEADGEAR, FACE, FACE_SHUT, POSE, heroSprite,
  WEAPON, WEAPON_GRIP, SLASH,
  TENT, DUMMY, CHEST_SHUT, CHEST_OPEN, FIRE, TREE, TREE_SMALL, BUSH, ROCK, FLOWER,
  GRASS_TUFT, POND, DECOR,
  BUBBLE_ALERT, BUBBLE_SLEEP, CROWN,
  blit, spriteW,
};
