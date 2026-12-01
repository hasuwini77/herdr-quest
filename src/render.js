"use strict";
// Drawing. One field, baked once per size, with camps and heroes composited
// back-to-front over it.

const { C, FIELD, STATE, STATE_ORDER, mix } = require("./palette.js");
const A = require("./art.js");
const { bakeGround, K } = require("./terrain.js");
const { HERO_W, HERO_H, CAMP_H, mulberry32, clamp } = require("./world.js");
const { A_BOLD, A_DIM } = require("./screen.js");
const { hash } = require("./palette.js");
const { tintAt, phaseAt, tintKey } = require("./daylight.js");

const BOX = { tl: "╭", tr: "╮", bl: "╰", br: "╯", h: "─", v: "│" };
const trunc = (s, n) => {
  s = String(s);
  return s.length <= n ? s : (n <= 1 ? s.slice(0, n) : s.slice(0, n - 1) + "…");
};

const chromeRows = (rows) => ({
  header: 1,
  feed: rows >= 30 ? 5 : rows >= 24 ? 4 : 0,
  keybar: 1,
});

// --- terrain -----------------------------------------------------------------

// Grass, roads and scenery depend only on the map size, never on which repos
// happen to be active, so this is baked once and blitted every frame.
function bakeField(world, W, H) {
  const rng = mulberry32(1342);
  // The ground itself is a tile map; see terrain.js. What is left here is the
  // stuff that sits ON it, which is scattered rather than tiled so it never
  // falls into a visible grid.
  const ground = bakeGround(world, W, H);
  const { tiles, kindAt, ramps, roads, lake } = ground;
  const fpal = fieldPal();

  // Plantable ground is now a lookup instead of the old "am I near a road?"
  // guesswork, so nothing grows out of a cliff face or paddles in the lake.
  const plantable = (x, y, w, h) => {
    for (const px of [x, x + (w >> 1), x + w - 1]) {
      for (const py of [y - 1, y - Math.min(h, 5)]) {
        if (kindAt(px, py) !== K.GRASS) return false;
      }
    }
    return true;
  };

  // A sparse meadow, baked in. Denser than this and it reads as wallpaper.
  const meadow = [...Array(2).fill(A.FLOWER), ...Array(5).fill(A.GRASS_TUFT)];
  for (let i = 0, want = Math.round((W * H) / 230); i < want * 3; i++) {
    const art = meadow[(rng() * meadow.length) | 0];
    const w = A.spriteW(art), h = art.length;
    const x = Math.round(rng() * (W - w));
    const y = Math.round(rng() * (H - h)) + h;
    if (!plantable(x, y, w, h)) continue;
    blitTiles(tiles, W, H, art, fpal, x, y - h);
  }

  // A treeline in every band between ranks. Without one, two ranks of camps
  // read as two stripes with a stripe of road between them; with it, a camp
  // sits in its own clearing and the next one is over the trees. It is the
  // cheapest thing on the map and it does the most for how it reads.
  const scenery = [];
  const plantTree = (x, y) => {
    const art = rng() < 0.58 ? A.TREE_SMALL : A.TREE;
    const w = A.spriteW(art), h = art.length;
    if (x < 0 || x + w > W || y - h < 0 || y >= H) return false;
    if (!plantable(x, y, w, h)) return false;
    if (scenery.some((o) => o.x < x + w - 2 && x < o.x + o.w - 2 &&
                            Math.abs(o.y - y) < 5)) return false;
    scenery.push({ art, x, y, w, h });
    return true;
  };
  for (let r = 0; r < world.rankCount - 1; r++) {
    const y0 = world.rankTop(r) + CAMP_H + 1;
    const y1 = world.rankTop(r + 1) - 1;
    if (y1 - y0 < 7) continue;
    const want = Math.round(W / 11);
    for (let tries = 0, got = 0; tries < want * 24 && got < want; tries++) {
      const x = Math.round(rng() * W);
      const y = y0 + Math.round(rng() * (y1 - y0));
      if (plantTree(x, y)) got++;
    }
  }

  // Trees, bushes, rocks and ponds are drawn per frame, not baked, so a hero
  // standing downstage of one occludes it.
  const bag = [...Array(6).fill(A.TREE_SMALL), ...Array(3).fill(A.TREE),
               ...Array(4).fill(A.BUSH), ...Array(3).fill(A.ROCK),
               ...Array(2).fill(A.POND[0])];
  const target = scenery.length + Math.round((W * H) / 155);
  for (let tries = 0; tries < 9000 && scenery.length < target; tries++) {
    const art = bag[(rng() * bag.length) | 0];
    const w = A.spriteW(art), h = art.length;
    const x = Math.round(rng() * (W - w));
    const y = Math.round(rng() * (H - h - 1)) + h;
    if (!plantable(x, y, w, h)) continue;
    if (scenery.some((o) => o.x < x + w + 1 && x < o.x + o.w + 1 &&
                            Math.abs(o.y - y) < Math.max(4, Math.min(o.h, h) * 0.6))) continue;
    const pond = art === A.POND[0];
    scenery.push({ art, x, y, w, h, pond });
    // Trees come in stands. One at a time reads as a park.
    if (art === A.TREE || art === A.TREE_SMALL) {
      for (let extra = 0; extra < 2 && rng() < 0.65; extra++) {
        const nx = x + Math.round((rng() - 0.5) * 26);
        const ny = y + Math.round((rng() - 0.5) * 12);
        if (nx < 0 || nx + w > W || ny - h < 0 || ny >= H) continue;
        if (!plantable(nx, ny, w, h)) continue;
        if (scenery.some((o) => o.x < nx + w - 3 && nx < o.x + o.w - 3 &&
                                Math.abs(o.y - ny) < 5)) continue;
        scenery.push({ art, x: nx, y: ny, w, h });
      }
    }
  }
  return { tiles, scenery, roads, ramps, lake, kindAt };
}

function blitTiles(tiles, W, H, rows, pal, x0, y0) {
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      const chr = rows[r][c];
      if (chr === ".") continue;
      const col = pal[chr];
      if (col === undefined) continue;
      const x = x0 + c, y = y0 + r;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      tiles[y * W + x] = col;
    }
  }
}

function fieldPal() {
  return {
    k: FIELD.outline, G: FIELD.leaf, g: FIELD.leafHi, D: FIELD.leafLo,
    o: FIELD.trunk, O: FIELD.trunkLo, d: FIELD.stone, v: FIELD.stoneLo,
    r: 0xe0553f, x: 0xfff3c0, y: FIELD.straw, w: FIELD.stone, W: 0xc8ccd6,
    b: 0x8a5f3a, B: 0x6f4c2d, s: 0xf6d3b0, e: 0x2a1c10,
    q: FIELD.water[0], Q: FIELD.water[2], N: 0xdfe6ef, L: FIELD.leafHi,
    T: FIELD.leafHi, A: FIELD.trunkLo, F: 0xa87c50,
  };
}

// Chests get their own set: the field's `g` is a leaf highlight and `y` is
// straw, which turned the treasure into a loaf of bread.
function chestPal() {
  return {
    ...fieldPal(),
    o: 0x8a5a30, k: FIELD.outline, w: 0xc8ccd6, W: 0xf0f3f8,
    g: 0xffd35c, y: 0xffc832, x: 0xfffbe0,
  };
}

function campPal(camp) {
  return {
    ...fieldPal(),
    b: camp.color.cloth, B: camp.color.shade, g: camp.color.pennant,
    v: mix(camp.color.shade, FIELD.outline, 0.65),
    o: FIELD.trunk, y: FIELD.straw, w: 0xc8ccd6, W: 0xf0f3f8,
  };
}

// Two tones per material, lit from the upper left. A single flat colour per
// material is what made the first heroes read as paper dolls.
function actorPal(actor, ghost) {
  const s = actor.skin;
  const white = 0xffffff;
  const legs = mix(s.body, FIELD.outline, 0.52);
  const boots = mix(FIELD.trunk, FIELD.outline, 0.3);
  const p = {
    k: FIELD.outline,
    h: s.hair, L: mix(s.hair, white, 0.3),
    H: s.hat, N: mix(s.hat, white, 0.28),
    s: s.skin, x: mix(s.skin, white, 0.26), S: mix(s.skin, FIELD.outline, 0.3),
    e: 0x241a12,
    b: s.body, T: mix(s.body, white, 0.34), B: mix(s.body, FIELD.outline, 0.46),
    t: mix(s.trim, white, 0.18),
    l: legs, A: mix(legs, FIELD.outline, 0.45),
    f: boots, F: mix(boots, white, 0.25),
    w: 0xc8ccd6, W: 0xf4f7fb, o: FIELD.trunk, g: 0x9fe8ff,
    y: FIELD.straw, r: 0xe0553f, G: FIELD.leaf, D: FIELD.leafLo,
    d: FIELD.stone, v: FIELD.stoneLo, Y: 0xfff0a0,
    q: FIELD.water[0], Q: FIELD.water[2],
  };
  if (ghost) for (const key of Object.keys(p)) p[key] = mix(p[key], FIELD.grass[0], 0.5);
  return p;
}

// --- chrome ------------------------------------------------------------------

function header(scr, world, ui) {
  const w = scr.cols;
  scr.fillRow(0, 0, w, C.mantle);
  let x = 1;
  x = scr.text(x, 0, "⌂", C.mauve, C.mantle, A_BOLD);
  x = scr.text(x + 1, 0, "herdquest", C.lavender, C.mantle, A_BOLD);
  x = scr.text(x + 1, 0, `${world.actors.size} on the field`, C.subtext0, C.mantle, 0);
  x = scr.text(x, 0, " · ", C.surface2, C.mantle, 0);
  x = scr.text(x, 0, `${world.camps.size} camps`, C.subtext0, C.mantle, 0);
  x += 2;
  // The blocked count is the whole point of the header, so on a narrow split
  // the labels drop away before the numbers do.
  const rightEdge = w - 12;
  const wide = rightEdge - x > STATE_ORDER.length * 13;
  for (const s of STATE_ORDER) {
    const n = world.counts[s] || 0;
    const shown = world.visible.has(s);
    if (!n && !shown) continue;
    if (x + (wide ? 14 : 5) > rightEdge) break;
    const st = STATE[s];
    const hot = s === "blocked" && n > 0;
    x = scr.text(x, 0, st.glyph, hot ? C.red : shown ? st.fg : C.surface2, C.mantle, hot ? A_BOLD : 0);
    x = scr.text(x, 0, `${wide ? " " : ""}${n} `, n && shown ? C.text : C.surface2, C.mantle, hot ? A_BOLD : 0);
    if (wide) x = scr.text(x, 0, `${st.label}${shown ? "" : "*"}  `, n && shown ? C.subtext0 : C.surface2, C.mantle, 0);
  }
  if (world.maxScroll > 0 && x + 10 < rightEdge) {
    const pct = Math.round((world.camera.y / world.maxScroll) * 100);
    scr.text(x + 1, 0, `map ${pct}%`, C.overlay1, C.mantle, 0);
  }
  const phaseCol = { night: C.lavender, dawn: C.peach, day: C.overlay1, dusk: C.maroon }[world.phase];
  scr.textRight(w - 1, 0, world.clock().toTimeString().slice(0, 8), phaseCol || C.overlay1, C.mantle, 0);
  if (!world.connected) scr.textRight(w - 11, 0, "⚠ herdr offline", C.red, C.mantle, A_BOLD);
  else if (ui.paused) scr.textRight(w - 11, 0, "▮▮ paused", C.yellow, C.mantle, A_BOLD);
}

function keybar(scr, world, ui) {
  const y = scr.rows - 1;
  scr.fillRow(y, 0, scr.cols, C.mantle);
  // Drop the low-priority hints before the important ones run off the edge.
  const wide = scr.cols >= 96;
  const keys = [
    ["←→", "hero"], ["↑↓", "camp"], ["enter", wide ? "jump to pane" : "jump"],
    ["a", wide ? "next alert" : "alert"],
    ...(wide ? [["i", ui.showAll ? "hide idle" : "show idle"],
                ["m", "map"], ["p", "pause"]] : []),
    ["q", "quit"],
  ];
  let rx = scr.cols - 1;
  for (let i = keys.length - 1; i >= 0; i--) {
    rx = scr.textRight(rx, y, keys[i][1], C.overlay1, C.mantle, 0) - 1;
    rx = scr.textRight(rx, y, keys[i][0], C.peach, C.mantle, A_BOLD) - 2;
  }
  const sel = ui.selected;
  const limit = rx - 2;
  let x = 1;
  if (sel && limit > 14) {
    const st = STATE[sel.status];
    x = scr.text(x, y, st.glyph, st.fg, C.mantle, A_BOLD);
    x = scr.text(x + 1, y, trunc(sel.agent.name, 24), C.text, C.mantle, A_BOLD);
    if (x + 6 < limit) x = scr.text(x, y, ` of ${trunc(sel.agent.realm, Math.max(3, limit - x - 4))}`, C.subtext0, C.mantle, 0);
    if (sel.agent.title && sel.agent.title !== sel.agent.name && x + 8 < limit) {
      scr.text(x, y, ` — ${trunc(sel.agent.title, limit - x - 4)}`, C.overlay1, C.mantle, A_DIM);
    }
  }
}

const KIND_COL = {
  working: C.peach, done: C.green, blocked: C.red, idle: C.overlay1,
  unknown: C.surface2, join: C.sapphire, leave: C.surface2,
};

function feed(scr, world, y, h) {
  if (h < 3) return;
  const w = scr.cols;
  scr.text(0, y, BOX.tl + BOX.h.repeat(w - 2) + BOX.tr, C.surface1, C.base, 0);
  for (let i = 1; i < h - 1; i++) {
    scr.text(0, y + i, BOX.v, C.surface1, C.base, 0);
    scr.fillRow(y + i, 1, w - 1, C.base);
    scr.text(w - 1, y + i, BOX.v, C.surface1, C.base, 0);
  }
  scr.text(0, y + h - 1, BOX.bl + BOX.h.repeat(w - 2) + BOX.br, C.surface1, C.base, 0);
  scr.text(2, y, " quest log ", C.subtext0, C.base, A_BOLD);
  const lines = world.feed.slice(-(h - 2));
  for (let i = 0; i < lines.length; i++) {
    const e = lines[i];
    const row = y + 1 + i;
    const dim = i < lines.length - 1 ? A_DIM : 0;
    let x = 2;
    x = scr.text(x, row, e.at.toTimeString().slice(0, 8), C.overlay0, C.base, dim);
    x = scr.text(x + 1, row, (STATE[e.kind] || { glyph: "•" }).glyph, KIND_COL[e.kind] || C.text, C.base, A_BOLD);
    x = scr.text(x + 1, row, trunc(e.name, 20).padEnd(20), C.text, C.base, dim);
    x = scr.text(x + 1, row, trunc(e.realm, 16).padEnd(16), C.overlay1, C.base, dim);
    scr.text(x + 1, row, trunc(e.text, Math.max(0, w - x - 3)), KIND_COL[e.kind] || C.subtext0, C.base, dim);
  }
}

// --- field -------------------------------------------------------------------

function poseFor(actor, now) {
  if (actor.status === "unknown") return { pose: "stand", shut: true, bob: Math.sin(now / 700) * 1.5 };
  if (actor.mode === "walk") {
    const f = Math.floor(actor.t / 130) % 4;
    return { pose: f === 0 ? "walkA" : f === 2 ? "walkB" : "stand", bob: f % 2 ? -1 : 0 };
  }
  if (actor.status === "working") {
    const phase = actor.modeT % 700;
    return { pose: "attack", swing: phase < 350 ? "up" : "down", strike: phase >= 350 && phase < 470 };
  }
  if (actor.status === "done") {
    return { pose: "cheer", bob: Math.floor(actor.modeT / 320) % 2 ? -1 : 0 };
  }
  if (actor.status === "blocked") {
    return { pose: "cheer", bob: -Math.abs(Math.sin(actor.modeT / 165)) * 4 };
  }
  if (actor.mode === "sleep") return { pose: "sit", shut: true, bob: 0 };
  return { pose: "stand", shut: actor.t % 3600 < 140, bob: 0 };
}

// The shadow is also the status light.
//
// This app exists to tell you which agents are working, which are done and
// which want you. A neutral grey ellipse under every hero said none of that -
// you had to read the prop beside them to know. Now each hero stands in a ring
// of their own state colour: an amber field is a herd at work, green is a herd
// finished, and a red ring pulsing on the road means go look. The dark core
// stays, so they still stand on the grass rather than float over it.
const MARK = {
  working: 0xffad5e, done: 0x86ef7a, blocked: 0xff4a4a,
  idle: 0x8a90a0, unknown: 0x6a6f7c,
};

function groundMark(scr, world, actor, cx, cy) {
  const rx = 6, ry = 2;
  const col = MARK[actor.status] || MARK.unknown;
  const lit = actor.status === "blocked"
    ? 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(world.now / 190))
    : actor.status === "idle" || actor.status === "unknown" ? 0.3 : 0.78;
  for (let dy = -ry; dy <= ry; dy++) {
    const span = Math.round(rx * Math.sqrt(Math.max(0, 1 - (dy / (ry + 0.5)) ** 2)));
    for (let dx = -span; dx <= span; dx++) {
      const x = Math.round(cx) + dx, y = Math.round(cy) + dy;
      const cur = scr.getPx(x, y);
      if (cur === null) continue;
      const edge = Math.abs(dx) >= span - 1 || Math.abs(dy) === ry;
      scr.px(x, y, edge ? mix(mix(cur, FIELD.shadow, 0.3), col, lit)
                        : mix(cur, FIELD.shadow, 0.46));
    }
  }
}

function drawActor(scr, world, camp, actor, ox, oy, clip, ui, tint) {
  const p = poseFor(actor, world.now);
  const ghost = actor.status === "unknown";
  const pal = actorPal(actor, ghost);
  const rows = A.heroSprite(actor.cls, p.pose, { shut: p.shut });
  const sx = ox + Math.round(actor.x);
  const feet = oy + Math.round(actor.y);
  const sy = feet + Math.round(p.bob || 0) - HERO_H;
  const flip = actor.facing < 0;

  const put = (rows, p2, x, y, extra) =>
    A.blit(scr, rows, p2, x, y, { clip, mix, tint, ...extra });

  groundMark(scr, world, actor, sx + HERO_W / 2, feet - 1);

  // Weapon goes behind the hero on the wind-up and in front on the strike, so
  // the swing has a direction.
  const weapon = A.WEAPON[actor.weapon];
  const grip = A.WEAPON_GRIP[actor.weapon];
  const swinging = actor.status === "working" && actor.mode === "act";
  const held = actor.mode !== "sleep" && !ghost;
  const handX = flip ? sx - 1 : sx + HERO_W - 1;
  const handY = sy + 12;
  const wx = flip ? handX - (weapon[0].length - grip.x - 1) : handX - grip.x;
  const wy = swinging && p.swing === "down" ? handY - grip.y + 5 : handY - grip.y;

  if (held && swinging && p.swing === "up") put(weapon, pal, wx, wy, { flip });
  put(rows, pal, sx, sy, { flip });
  if (held && !(swinging && p.swing === "up")) put(weapon, pal, wx, wy, { flip });

  if (swinging && p.strike) {
    A.blit(scr, A.SLASH, { x: 0xffffff, X: 0x9fe8ff }, flip ? sx - 7 : sx + HERO_W - 1, sy + 2,
           { flip, clip, mix });
  }
  if (actor.status === "blocked") {
    const hot = Math.floor(world.now / 300) % 2 === 0;
    A.blit(scr, A.BUBBLE_ALERT,
           { w: 0xfff6e8, k: hot ? 0xe23c3c : FIELD.outline, r: 0xe23c3c },
           sx + HERO_W - 3, sy - 13, { clip, mix });
  } else if (actor.mode === "sleep") {
    put(A.BUBBLE_SLEEP, { w: 0xe8eef6, k: FIELD.outline, g: 0x6f7a8a },
        sx + HERO_W - 3, sy - 10);
  }
  if (actor.agent.focused) {
    A.blit(scr, A.CROWN, { y: 0xffd35c, Y: 0xfff3c0, k: 0x8a6a12 }, sx + 3, sy - 5, { clip, mix });
  }
  if (ui.selected && ui.selected.key === actor.key) {
    const col = Math.floor(world.now / 300) % 2 ? 0xffffff : 0xffe08a;
    const L = sx - 2, R = sx + HERO_W + 1, T = sy - 2, B = feet + 1;
    for (const [cx, dx] of [[L, 1], [R, -1]]) {
      for (const [cy, dy] of [[T, 1], [B, -1]]) {
        scr.px(cx, cy, col); scr.px(cx + dx, cy, col);
        scr.px(cx, cy + dy, col); scr.px(cx, cy + dy * 2, col);
      }
    }
  }
}

const PLATE_BG = 0x0d1a09;

function plate(scr, cx, row, text, fg, bold) {
  const label = ` ${text} `;
  const x = clamp(Math.round(cx - label.length / 2), 0, scr.cols - label.length);
  scr.text(x, row, label, fg, PLATE_BG, bold ? A_BOLD : 0);
  return { x0: x, x1: x + label.length, row };
}

// A camp's plate says how the camp is doing, not just what it is called:
// "api-gateway ⚠1 ◆2 ✓1". Reading the field then costs one glance at the
// plates instead of counting heroes, which is what you actually want from
// twelve camps on one screen.
function campPlate(scr, cx, row, camp) {
  const n = {};
  for (const a of camp.actors) n[a.status] = (n[a.status] || 0) + 1;
  const tally = STATE_ORDER.filter((st) => n[st]).map((st) => ({ st, txt: `${STATE[st].glyph}${n[st]}` }));
  const name = trunc(camp.name, 20);
  const len = name.length + 2 + tally.reduce((m, t) => m + t.txt.length + 1, 0);
  const x = clamp(Math.round(cx - len / 2), 0, Math.max(0, scr.cols - len));
  const hot = (n.blocked || 0) > 0;
  let px = scr.text(x, row, ` ${name}`, hot && camp.alarm > 0.4 ? C.red : C.subtext1, PLATE_BG, A_BOLD);
  for (const t of tally) {
    px = scr.text(px + 1, row, t.txt, STATE[t.st].fg, PLATE_BG,
                  t.st === "blocked" ? A_BOLD : 0);
  }
  px = scr.text(px, row, " ", C.subtext1, PLATE_BG, 0);
  return { x0: x, x1: px, row };
}

// What the field says when there is nobody standing on it. Two situations look
// identical from the grass - the herd is quiet, or we cannot see the herd - and
// the second one used to print a raw Node errno at you, which says what failed
// and nothing whatever about what to do next.
function noticeLines(world) {
  if (world.connected) {
    return [
      ["the fields are quiet", C.subtext1, A_BOLD],
      ["nobody is working, done or blocked right now", C.overlay1, 0],
    ];
  }
  const home = process.env.HOME || "";
  const sock = world.socketPath || "";
  const tilde = home && sock.startsWith(home + "/") ? "~" + sock.slice(home.length) : sock;
  // The socket gets a line to itself. Inlined into the sentence, a path from a
  // temp dir stretched the panel clean across the terminal.
  const shown = tilde.length > 62 ? "…" + tilde.slice(-61) : tilde;
  const every = world.pollMs
    ? `every ${(world.pollMs / 1000).toFixed(world.pollMs % 1000 ? 1 : 0)}s` : "";
  const head = {
    ENOENT: "herdr isn't running",
    ECONNREFUSED: "herdr isn't listening",
    ETIMEDOUT: "herdr isn't answering",
    ECLOSED: "herdr hung up",
  }[world.lastErrorCode] || "can't reach herdr";
  const why = {
    ENOENT: "there is no socket at",
    ECONNREFUSED: "the socket is there, but nothing is behind it",
    ETIMEDOUT: "the socket accepted the connection, then went quiet",
    ECLOSED: "the socket closed on us mid-request",
  }[world.lastErrorCode] || world.lastError || "socket unavailable";
  // ETIMEDOUT and ECLOSED mean herdr IS up and merely isn't answering, so
  // telling you to start it would be the wrong instruction.
  const down = world.lastErrorCode === "ENOENT" || world.lastErrorCode === "ECONNREFUSED";
  const fix = down
    ? "start herdr and this reconnects on its own"
    : "herdr is up but not answering — this keeps trying";
  return [
    [`⚠  ${head}`, C.red, A_BOLD],
    [why, C.overlay1, 0],
    ...(shown ? [[shown, C.subtext0, 0]] : []),
    ["", C.overlay1, 0],
    [`${fix}${every ? ", " + every : ""}`, C.subtext1, 0],
    ["no herdr to hand?  press q, then run  herdquest --demo", C.overlay1, 0],
  ];
}

// A centred panel rather than a single plate, because the offline case has
// something to say and one line of grass-coloured text is not the place.
function notice(scr, world, top, rowsAvail) {
  const lines = noticeLines(world);
  const wide = Math.min(scr.cols - 6, lines.reduce((m, l) => Math.max(m, l[0].length), 0) + 6);
  const x0 = Math.max(0, Math.round((scr.cols - wide) / 2));
  const y0 = Math.max(top, top + Math.round((rowsAvail - lines.length) / 2) - 1);
  for (let i = -1; i <= lines.length; i++) {
    const row = y0 + i;
    if (row < top || row >= top + rowsAvail) continue;
    scr.fillRow(row, x0, x0 + wide, PLATE_BG);
  }
  lines.forEach(([text, fg, at], i) => {
    const row = y0 + i;
    if (row < top || row >= top + rowsAvail) return;
    const t = trunc(text, wide - 4);
    scr.text(x0 + Math.round((wide - t.length) / 2), row, t, fg, PLATE_BG, at);
  });
}

// Ambient life. No state: position is a function of the clock, so it costs
// nothing and never desynchronises.
function butterflies(scr, world, oy, W, H) {
  const night = world.phase === "night";
  const n = Math.max(3, Math.round(W / (night ? 22 : 34)));
  for (let i = 0; i < n; i++) {
    const t = world.now / 1000 + i * 7.3;
    const x = Math.round((0.5 + 0.46 * Math.sin(t * 0.19 + i * 1.7)) * (W - 4)) + 2;
    const y = Math.round((0.5 + 0.42 * Math.sin(t * 0.27 + i * 2.3)) * (H - 4)) + 2;
    if (night) {
      // Fireflies: a pulsing core with a soft halo.
      const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(world.now / 380 + i * 2.1));
      const core = mix(0x2a3a20, 0xd6ff8a, pulse);
      scr.px(x, oy + y, core);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const cur = scr.getPx(x + dx, oy + y + dy);
        if (cur !== null) scr.px(x + dx, oy + y + dy, mix(cur, 0xa8e070, 0.3 * pulse));
      }
      continue;
    }
    const up = Math.floor(world.now / 150 + i) % 2 === 0;
    const col = [0xfff3c0, 0xffd35c, 0xf7b8d4, 0xdff4ff][i % 4];
    scr.px(x, oy + y, 0x2a2418);
    scr.px(x - 1, oy + y - (up ? 1 : 0), col);
    scr.px(x + 1, oy + y - (up ? 1 : 0), col);
  }
}

// A corner map of the whole field, so scrolling never costs you the overview.
function minimap(scr, world, ui, top, rowsAvail) {
  // On a small terminal the overview would cover the thing it summarises.
  if (rowsAvail < 13 || scr.cols < 60) return;
  const mw = Math.min(28, Math.max(14, Math.round(scr.cols * 0.11)));
  const cap = Math.max(7, Math.round(rowsAvail * 2 * 0.24));
  const mh = Math.max(7, Math.min(cap, Math.round((mw * world.map.h) / Math.max(1, world.map.w))));
  // Bottom right: camps pack from the top left, so this corner is usually
  // terrain rather than something you wanted to look at.
  const x0 = scr.cols - mw - 2;
  const y0 = (top + rowsAvail) * 2 - mh - 3;
  if (x0 < 4 || y0 < top * 2 + 2) return;

  for (let y = -1; y <= mh; y++) {
    for (let x = -1; x <= mw; x++) {
      const edge = y === -1 || y === mh || x === -1 || x === mw;
      const cur = scr.getPx(x0 + x, y0 + y);
      if (cur === null) continue;
      scr.px(x0 + x, y0 + y, edge ? 0xdfe6ef : mix(cur, 0x0b1408, 0.58));
    }
  }
  const sx = mw / Math.max(1, world.map.w), sy = mh / Math.max(1, world.map.h);
  for (const camp of world.campList()) {
    const worst = camp.actors.some((a) => a.status === "blocked") ? "blocked"
      : camp.actors.some((a) => a.status === "working") ? "working" : "done";
    const col = { blocked: 0xf05050, working: 0xfab387, done: 0x8fe08a }[worst];
    const cx = x0 + Math.round((camp.rect.x + camp.rect.w / 2) * sx);
    const cy = y0 + Math.round((camp.rect.y + camp.rect.h / 2) * sy);
    const sel = ui.selected && ui.selected.agent.realm === camp.name;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) scr.px(cx + dx, cy + dy, col);
    if (sel) {
      for (const [dx, dy] of [[-1, -1], [2, -1], [-1, 2], [2, 2]]) scr.px(cx + dx, cy + dy, 0xffffff);
    }
  }
  // Viewport rectangle.
  const vy0 = y0 + Math.round(world.camera.y * sy);
  const vy1 = y0 + Math.round((world.camera.y + world.view.h) * sy) - 1;
  for (let x = x0; x < x0 + mw; x += 2) { scr.px(x, vy0, 0xffffff); scr.px(x, vy1, 0xffffff); }
  for (let y = vy0; y <= vy1; y += 2) { scr.px(x0, y, 0xffffff); scr.px(x0 + mw - 1, y, 0xffffff); }
}

// Anything urgent that scrolled off the top or bottom gets an arrow.
function offscreenAlerts(scr, world, oy, viewH) {
  const camY = world.camera.y;
  for (const camp of world.campList()) {
    if (!camp.actors.some((a) => a.status === "blocked")) continue;
    const cy = camp.rect.y + 20;
    const above = cy < camY + 4, below = cy > camY + viewH - 4;
    if (!above && !below) continue;
    const on = Math.floor(world.now / 300) % 2 === 0;
    const col = on ? 0xf05050 : 0xffb0b0;
    const x = clamp(camp.rect.x + Math.round(camp.rect.w / 2), 4, scr.cols - 5);
    const base = above ? oy + 1 : oy + viewH - 2;
    for (let i = 0; i < 4; i++) {
      const w = 3 - i;
      for (let dx = -w; dx <= w; dx++) scr.px(x + dx, base + (above ? i : -i), col);
    }
  }
}

function drawField(scr, world, ui, top, rowsAvail) {
  const viewW = scr.cols, viewH = rowsAvail * 2;
  const oy = top * 2;
  const clip = { x0: 0, y0: oy, x1: viewW, y1: oy + viewH };
  if (world.setViewport(viewW, viewH) || !world.field) {
    world.field = bakeField(world, world.map.w, world.map.h);
  }
  if (ui.selected) world.lookAt(ui.selected.y, ui.snapCamera);
  ui.snapCamera = false;

  const tint = world.tint;
  const TINT = tint.amount > 0.005 ? [tint.color, tint.amount] : undefined;
  const paint = (rows, pal, x, y, extra) =>
    A.blit(scr, rows, pal, x, y, { clip, mix, tint: TINT, ...extra });

  // A tinted copy of the terrain, rebuilt only when the light moves.
  const key = tintKey(tint);
  if (world.field.tintKey !== key) {
    const src = world.field.tiles;
    const out = world.field.tinted || (world.field.tinted = new Int32Array(src.length));
    if (TINT) for (let i = 0; i < src.length; i++) out[i] = mix(src[i], tint.color, tint.amount);
    else out.set(src);
    world.field.tintKey = key;
  }
  const tiles = world.field.tinted;
  const { scenery } = world.field;
  const W = world.map.w;
  const camY = Math.round(world.camera.y);
  for (let sy = 0; sy < viewH; sy++) {
    const my = sy + camY;
    if (my < 0 || my >= world.map.h) continue;
    for (let x = 0; x < viewW; x++) scr.px(x, oy + sy, tiles[my * W + x]);
  }
  const SY = (mapY) => oy + mapY - camY;
  const visible = (mapY, pad = 44) => mapY > camY - pad && mapY < camY + viewH + 24;

  const camps = world.campList();
  const fpal = fieldPal();
  const draw = [];

  // Scenery a camp has moved on top of is filtered out once per repack, not
  // once per frame, and the survivors are kept sorted so the visible slice is
  // a scan from where the camera is rather than a pass over the whole map.
  if (!world.scenerySorted || world.sceneryKey !== camps.length + ":" + world.map.h) {
    const boxes = camps.map((c) => c.rect);
    world.scenerySorted = scenery
      .filter((o) => !boxes.some((r) => o.x + o.w > r.x - 1 && o.x < r.x + r.w + 1 &&
                                        o.y > r.y + 2 && o.y - o.h < r.y + 36))
      .sort((a, b) => a.y - b.y);
    world.sceneryKey = camps.length + ":" + world.map.h;
  }
  const pondArt = A.POND[Math.floor(world.now / 700) % A.POND.length];
  for (const o of world.scenerySorted) {
    if (o.y <= camY - 44) continue;
    if (o.y >= camY + viewH + 24) break;
    const art = o.pond ? pondArt : o.art;
    draw.push({ y: o.y, fn: () => paint(art, fpal, o.x, SY(o.y - o.h)) });
  }

  if (!camps.length) {
    draw.sort((a, b) => a.y - b.y);
    for (const d of draw) d.fn();
    notice(scr, world, top, rowsAvail);
    return;
  }

  for (const camp of camps) {
    if (!visible(camp.rect.y + 40, 70)) continue;
    const a = camp.anchor;
    const L = camp.layout();
    const pal = campPal(camp);
    const tent = camp.tent;
    draw.push({ y: tent.y, fn: () => paint(A.TENT, pal, tent.x, SY(tent.y - A.TENT.length)) });
    if (L.dummy) {
      draw.push({ y: L.dummy.y, fn: () => paint(A.DUMMY, fpal, L.dummy.x, SY(L.dummy.y - A.DUMMY.length)) });
    }
    if (L.chest) {
      draw.push({
        y: L.chest.y,
        fn: () => {
          const art = camp.chestOpen ? A.CHEST_OPEN : A.CHEST_SHUT;
          paint(art, chestPal(), L.chest.x, SY(L.chest.y - art.length));
        },
      });
    }
    for (const actor of camp.actors) {
      draw.push({ y: actor.y, fn: () => drawActor(scr, world, camp, actor, 0, oy - camY, clip, ui, TINT) });
    }
  }
  draw.sort((a, b) => a.y - b.y);
  for (const d of draw) d.fn();

  for (const p of world.particles) {
    const t = 1 - p.age / p.life;
    const col = p.kind === "straw"
      ? mix(FIELD.straw, FIELD.strawLo, 1 - t)
      : [0xffd35c, 0xfff3c0, 0xffe08a, 0xffffff][p.hue % 4];
    const x = Math.round(p.x), y = SY(Math.round(p.y));
    if (x >= 0 && x < viewW && y >= clip.y0 && y < clip.y1) {
      scr.px(x, y, TINT ? mix(col, TINT[0], TINT[1] * 0.5) : col);
    }
  }

  butterflies(scr, world, oy, viewW, viewH);

  const taken = [];
  for (const camp of camps) {
    if (!visible(camp.rect.y + 40, 70)) continue;
    const a = camp.anchor;
    const row = top + Math.round((SY(a.y - A.TENT.length - 2) - oy) / 2);
    if (row < top || row >= top + rowsAvail) continue;
    taken.push(campPlate(scr, a.x, row, camp));
  }
  for (const camp of camps) {
    if (!visible(camp.rect.y + 40, 70)) continue;
    for (const actor of [...camp.actors].sort((x, y2) => x.y - y2.y)) {
      const row = top + Math.round((SY(actor.y + 2) - oy) / 2);
      if (row < top || row >= top + rowsAvail) continue;
      const st = STATE[actor.status];
      const selected = ui.selected && ui.selected.key === actor.key;
      const name = trunc(actor.agent.name, 14);
      const cx = actor.x + HERO_W / 2;
      const x0 = Math.round(cx - (name.length + 2) / 2);
      if (taken.some((t) => t.row === row && x0 < t.x1 && x0 + name.length + 2 > t.x0)) continue;
      taken.push(plate(scr, cx, row, name, selected ? 0xffffff : st.fg, selected));
    }
  }

  offscreenAlerts(scr, world, oy, viewH);
  if (world.maxScroll > 0 && !ui.hideMinimap) minimap(scr, world, ui, top, rowsAvail);
}

function drawFrame(scr, world, ui) {
  scr.clear(C.base, C.text);
  const ch = chromeRows(scr.rows);
  const fieldRows = Math.max(6, scr.rows - ch.header - ch.feed - ch.keybar);
  header(scr, world, ui);
  drawField(scr, world, ui, ch.header, fieldRows);
  if (ch.feed) feed(scr, world, ch.header + fieldRows, ch.feed);
  keybar(scr, world, ui);
  ui.fieldRows = fieldRows;
}

module.exports = { drawFrame, bakeField, chromeRows, trunc, fieldPal, campPal, chestPal, actorPal, noticeLines };
