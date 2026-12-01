"use strict";
// Ground as a tile map, not a noise field.
//
// v0.5 sampled fbm once per ground pixel. Up close that is a blurry green
// cloud - no edges, no repeated motif, nothing for the eye to lock onto. A
// 16-bit overworld is the opposite: a handful of hand-drawn 4x4 tiles laid on
// a grid, with a hard 1px rim wherever two materials meet.
//
// So the ground is built in two passes. First a KIND per tile - grass, dirt,
// rock, water - decided from noise sampled at TILE resolution, which is what
// makes the patch edges land on whole tiles instead of smearing across three
// pixels. Then a raster pass paints each tile's motif and rims it against its
// neighbours. Every edge in the result is a hard pixel step, which is the
// whole difference between "sharp" and "soft".

const { FIELD, mix } = require("./palette.js");
const { fbm, hash2 } = require("./noise.js");

const T = 4;          // tile edge, in half-block pixels
const SEED = 1337;
const RAMP_W = 12;    // the cut through a cliff face
const ROAD_HALF = 2;  // road is 2*ROAD_HALF+1 px wide, rims included. A hero
                      // is 12px across: this is a footpath, not a carriageway,
                      // and at ROAD_HALF 3 it read as a brown ribbon laid over
                      // the map rather than a track worn into it.

// One curve, read by the kind map, the bridges and the paint pass alike, so a
// plank never lands where the road isn't. The swing is a good half of the band
// between ranks, at a low enough frequency to read as a road going somewhere
// rather than as jitter.
function roadCentre(world) {
  const swing = Math.max(8, Math.round(world.gap * 0.7));
  return (baseY, x) => Math.round(baseY +
    (fbm(x / 27, baseY / 9, SEED + 7, 2) - 0.5) * swing * 2 +
    (fbm(x / 7, baseY / 5, SEED + 41, 2) - 0.5) * 3);
}

const K = {
  GRASS: 0, DIRT: 1, LIP: 2, ROCK: 3, SHADE: 4,
  SAND: 5, SHALLOW: 6, DEEP: 7, BRIDGE: 8,
};
// What a road may be laid over. Rock, lip and cliff shadow are deliberately
// absent: a road that paves the drop erases the only thing giving the map
// relief, which is exactly what it did the first time round.
const DRY = new Set([K.GRASS, K.DIRT, K.SAND]);

// --- motifs ------------------------------------------------------------------
// '.' base, 'h' highlight, 'l' lowlight. Four rows, four columns, no more:
// anything busier stops reading as a tile and starts reading as noise again.

const GRASS_MOTIF = [
  ["....", "..h.", ".hh.", "...."],   // tuft
  [".h..", "hh..", "....", "...."],   // tuft, other corner
  ["....", "....", "..h.", ".h.."],   // two blades
  ["...l", "....", "l...", "...."],   // shade specks
  ["....", "l...", "....", "..l."],
  ["....", "...h", "..h.", "...."],
];
const DIRT_MOTIF = [
  ["....", "..l.", "....", "...."],
  [".h..", "....", "....", "..l."],
  ["....", "....", ".l..", "...."],
  ["...h", "....", "....", "l..."],
  ["..l.", "....", "h...", "...."],
];
const ROCK_MOTIF = [
  ["h...", "h...", "....", "...."],   // vertical strata, lit from the left
  ["....", "..h.", "..h.", "..h."],
  [".l..", ".l..", "....", "...."],
  ["....", "...l", "...l", "...."],
  ["....", "....", "....", "...."],
];
const SAND_MOTIF = [
  ["....", "..l.", "....", "...."],
  [".l..", "....", "....", "...l"],
  ["....", "....", "..h.", "...."],
];
const WATER_MOTIF = [
  ["....", ".hh.", "....", "...."],   // a caught highlight, not a ripple field
  ["....", "....", "..hh", "...."],
  ["....", "....", "....", "...."],
  ["....", "....", "....", "...."],
];

// base / highlight / lowlight per kind. The raster pass never reaches for a
// colour that isn't in here, so retuning the palette retunes the whole map.
function kindColors() {
  const R = FIELD.rock;
  return {
    [K.DIRT]: { base: FIELD.dirt[0], h: FIELD.dirtHi, l: FIELD.dirt[2], rim: FIELD.dirtEdge, motif: DIRT_MOTIF },
    [K.LIP]: { base: mix(FIELD.grass[3], 0xffffff, 0.1), h: mix(FIELD.grass[3], 0xffffff, 0.26), l: FIELD.grass[0], rim: null, motif: GRASS_MOTIF },
    [K.ROCK]: { base: R.mid, h: R.hi, l: R.lo, rim: FIELD.outline, motif: ROCK_MOTIF },
    [K.SHADE]: { base: mix(FIELD.grass[4], 0x000000, 0.42), h: null, l: null, rim: null, motif: null },
    [K.SAND]: { base: FIELD.sand, h: mix(FIELD.sand, 0xffffff, 0.2), l: FIELD.sandLo, rim: FIELD.sandLo, motif: SAND_MOTIF },
    [K.SHALLOW]: { base: FIELD.water[1], h: FIELD.water[2], l: FIELD.water[0], rim: FIELD.foam, motif: WATER_MOTIF },
    [K.DEEP]: { base: FIELD.water[0], h: FIELD.water[1], l: FIELD.waterDeep, rim: null, motif: WATER_MOTIF },
    [K.BRIDGE]: { base: FIELD.bridge.deck, h: null, l: FIELD.bridge.gap, rim: FIELD.bridge.rail, motif: null },
  };
}

// Grass gets its tone from a second, coarser noise so the field has broad
// patches instead of per-tile confetti; the motif then decorates within.
function grassTone(tx, ty) {
  const q = fbm(tx / 7, ty / 4.2, SEED + 17, 2);
  const shade = fbm(tx / 17, ty / 9, SEED + 29, 2);
  // A second, much coarser sample darkens whole meadows at a time. Without it
  // the five tones average out at this zoom and the field reads as one flat
  // green, which is a lawn rather than country.
  const t = q * 0.72 + shade * 0.28;
  if (t < 0.38) return FIELD.grass[4];
  if (t < 0.46) return FIELD.grass[2];
  if (t < 0.57) return FIELD.grass[0];
  if (t < 0.68) return FIELD.grass[1];
  return FIELD.grass[3];
}

// --- kind map ----------------------------------------------------------------

function buildKinds(world, TW, TH, W) {
  const kind = new Uint8Array(TW * TH).fill(K.GRASS);
  const at = (tx, ty) => (tx < 0 || ty < 0 || tx >= TW || ty >= TH ? -1 : ty * TW + tx);
  const set = (tx, ty, k) => { const i = at(tx, ty); if (i >= 0) kind[i] = k; };

  // Plateaus. Each rank of camps stands on high ground; between ranks the land
  // drops away as a rock face with a ramp cut through it. That, and not the
  // scenery, is what stops the map reading as one endless lawn.
  const ramps = [];
  const cliffTiles = Math.max(1, Math.round(world.cliffH / T));
  for (let r = 0; r < world.rankCount - 1; r++) {
    if (!world.hasCliff) break;
    const top = world.cliffTop(r);
    const rampX = world.rampX(r);
    ramps.push({ x: rampX, w: RAMP_W, top, bottom: top + world.cliffH });
    for (let tx = 0; tx < TW; tx++) {
      const x = tx * T;
      // The lip wobbles by whole tiles, so the skyline is a clean staircase.
      const lip = Math.round((fbm(tx / 5, r * 7, SEED + 71, 2) - 0.5) * 2);
      const ty0 = Math.round(top / T) + lip;
      if (x + T > rampX && x < rampX + RAMP_W) {
        for (let d = -1; d <= cliffTiles; d++) set(tx, ty0 + d, K.DIRT);
        continue;
      }
      set(tx, ty0 - 1, K.LIP);
      for (let d = 0; d < cliffTiles; d++) set(tx, ty0 + d, K.ROCK);
      set(tx, ty0 + cliffTiles, K.SHADE);
    }
  }

  // Roads: one along each plateau, joined through the ramps. The centreline is
  // rounded to the tile grid before anything is painted, so a road edge is a
  // staircase of whole tiles rather than a feathered smear.
  const roads = [];
  for (let r = 0; r < world.rankCount; r++) roads.push(world.roadY(r));
  // The centreline is a pixel-resolution curve, and it has to actually wander.
  // The first cut wobbled by +-2px, which rounds to the same tile the whole
  // width - a dead straight brown band across the screen, which is the single
  // most artificial thing a map like this can do.
  const roadY = roadCentre(world);
  for (const baseY of roads) {
    for (let x = 0; x < W; x++) {
      const cy = roadY(baseY, x);
      for (let d = -ROAD_HALF; d <= ROAD_HALF; d++) {
        const i = at((x / T) | 0, ((cy + d) / T) | 0);
        // A road crosses grass and sand, but never paves the drop: erase the
        // lip or the cliff shadow and the map loses the only relief it has.
        if (i >= 0 && DRY.has(kind[i])) kind[i] = K.DIRT;
      }
    }
  }
  // The switchback that joins one plateau's road to the next. Three tiles of
  // it plus a wandering centre unioned into a twelve-pixel column running the
  // whole height of the band, which read as a wall, not a path down a hill.
  for (let i = 0; i < ramps.length; i++) {
    const cx = ramps[i].x + Math.round(RAMP_W / 2);
    const ty0 = ((roads[i] / T) | 0), ty1 = ((roads[i + 1] / T) | 0);
    for (let ty = ty0; ty <= ty1; ty++) {
      const wob = Math.round((fbm(ty / 5, 5, SEED + 23, 2) - 0.5) * 2);
      const tcx = Math.round(cx / T) + wob;
      for (let d = 0; d <= 1; d++) set(tcx + d, ty, K.DIRT);
    }
  }

  // The lake, with a sand shore. Marked coarsely here so nothing is planted in
  // it; the shoreline itself is drawn per pixel further down.
  const lake = lakeShape(world, W, TH * T);
  for (let y = lake.y0; lake.rx > 0 && y < lake.y1; y++) {
    for (let x = 0; x < W; x++) {
      const d = lake.dist(x + 0.5, y + 0.5);
      if (d > 1.22) continue;
      set((x / T) | 0, (y / T) | 0, d > 0.99 ? K.SAND : d > 0.66 ? K.SHALLOW : K.DEEP);
    }
  }

  // A plank bridge wherever a road had to cross the water.
  for (const baseY of roads) {
    for (let x = 0; x < W; x++) {
      const cy = roadY(baseY, x);
      for (let d = -ROAD_HALF; d <= ROAD_HALF; d++) {
        const i = at((x / T) | 0, ((cy + d) / T) | 0);
        if (i >= 0 && (kind[i] === K.SHALLOW || kind[i] === K.DEEP)) kind[i] = K.BRIDGE;
      }
    }
  }

  return { kind, ramps, roads, lake };
}

// An ellipse with a noise-perturbed edge, so the shoreline isn't a perfect
// oval. Position comes from the world, which packs the camps around it.
function lakeShape(world, W, H) {
  // No lake is a legitimate answer: a herd wide enough to fill the last rank
  // leaves nowhere to put one.
  if (!world.lake) {
    return { cx: 0, cy: 0, rx: 0, ry: 0, y0: 0, y1: 0, dist: () => 9, inside: () => false };
  }
  const { cx, cy, rx, ry } = world.lake;
  const y0 = Math.max(0, cy - ry - 8), y1 = Math.min(H, cy + ry + 8);
  const dist = (x, y) => {
    const wob = (fbm(x / 15, y / 8, 2024, 2) - 0.5) * 0.28;
    return Math.hypot((x - cx) / rx, (y - cy) / ry) + wob;
  };
  return { cx, cy, rx, ry, y0, y1, dist, inside: (x, y) => y >= y0 && y < y1 && dist(x, y) <= 1.06 };
}

// --- raster ------------------------------------------------------------------

function rasterize(kind, TW, TH, W, H) {
  const tiles = new Int32Array(W * H);
  const COL = kindColors();
  const put = (x, y, c) => { if (x >= 0 && y >= 0 && x < W && y < H) tiles[y * W + x] = c; };
  const kAt = (tx, ty) => (tx < 0 || ty < 0 || tx >= TW || ty >= TH ? -1 : kind[ty * TW + tx]);

  for (let ty = 0; ty < TH; ty++) {
    for (let tx = 0; tx < TW; tx++) {
      const k = kind[ty * TW + tx];
      const spec = COL[k];
      const base = k === K.GRASS ? grassTone(tx, ty) : spec.base;
      const hi = k === K.GRASS ? FIELD.grassHi : spec.h;
      const lo = k === K.GRASS ? FIELD.grassLo : spec.l;
      const motif = k === K.GRASS ? GRASS_MOTIF : spec.motif;

      for (let py = 0; py < T; py++)
        for (let px = 0; px < T; px++) put(tx * T + px, ty * T + py, base);

      // Roughly half the tiles stay plain. Decorate every one and the grid
      // itself becomes the pattern you notice.
      const roll = hash2(tx, ty, SEED + 3);
      if (motif && roll > 0.52) {
        const rows = motif[((roll - 0.52) * motif.length * 2.08) | 0] || motif[0];
        for (let py = 0; py < T; py++) {
          for (let px = 0; px < T; px++) {
            const c = rows[py][px];
            if (c === "h" && hi != null) put(tx * T + px, ty * T + py, hi);
            else if (c === "l" && lo != null) put(tx * T + px, ty * T + py, lo);
          }
        }
      }

      // Planks read as planks only if the gap lands on the same pixel every
      // tile, so the bridge is drawn rather than dithered.
      if (k === K.BRIDGE) {
        for (let py = 0; py < T; py++) put(tx * T, ty * T + py, FIELD.bridge.gap);
      }

      // The rim. One pixel of the tile's own rim colour on every side facing a
      // different material - the single detail that turns flat colour fields
      // into something that reads as drawn.
      if (!spec || !spec.rim) continue;
      const same = (k2) => k2 === k ||
        (k === K.SHALLOW && k2 === K.DEEP) || (k === K.DEEP && k2 === K.SHALLOW);
      const rim = spec.rim;
      if (!same(kAt(tx, ty - 1))) for (let px = 0; px < T; px++) put(tx * T + px, ty * T, rim);
      if (!same(kAt(tx, ty + 1))) for (let px = 0; px < T; px++) put(tx * T + px, ty * T + T - 1, rim);
      if (!same(kAt(tx - 1, ty))) for (let py = 0; py < T; py++) put(tx * T, ty * T + py, rim);
      if (!same(kAt(tx + 1, ty))) for (let py = 0; py < T; py++) put(tx * T + T - 1, ty * T + py, rim);
    }
  }
  return tiles;
}

// --- refinement --------------------------------------------------------------
//
// Roads and shorelines are drawn again, at pixel resolution, over the tile map.
// A 4px grid is the right unit for grass and rock - the weave is what gives the
// ground its texture - but a path and a waterline are CURVES, and quantising a
// curve to four-pixel steps does not read as sharp, it reads as a staircase.
// Drawn per pixel with hard 1px rims they stay every bit as crisp and stop
// looking like they were assembled out of chocolate bars.

const dirtTone = (x, y) => {
  const r = hash2(x, y, SEED + 61);
  return r > 0.72 ? FIELD.dirtHi : r < 0.26 ? FIELD.dirt[2] : FIELD.dirt[0];
};
const waterTone = (x, y, deep) => {
  const r = hash2(x, y, SEED + 83);
  const base = deep ? FIELD.waterDeep : FIELD.water[1];
  return r > 0.86 ? (deep ? FIELD.water[0] : FIELD.water[2]) : base;
};
const sandTone = (x, y) =>
  (hash2(x, y, SEED + 97) > 0.82 ? mix(FIELD.sand, 0xffffff, 0.18) : FIELD.sand);

function paintRoads(tiles, kind, W, H, TW, TH, world, roads) {
  const roadY = roadCentre(world);
  const kAt = (x, y) => {
    const tx = (x / T) | 0, ty = (y / T) | 0;
    return (tx < 0 || ty < 0 || tx >= TW || ty >= TH) ? -1 : kind[ty * TW + tx];
  };
  for (const baseY of roads) {
    for (let x = 0; x < W; x++) {
      const cy = roadY(baseY, x);
      // Fill the gap a climbing centreline leaves between one column and the
      // next, or a road on a slope comes out as a dotted line.
      const prev = x > 0 ? roadY(baseY, x - 1) : cy;
      const top = Math.min(cy, prev) - ROAD_HALF, bot = Math.max(cy, prev) + ROAD_HALF;
      for (let y = top; y <= bot; y++) {
        if (y < 0 || y >= H) continue;
        const k = kAt(x, y);
        if (k === K.ROCK || k === K.LIP || k === K.SHADE) continue;
        const rim = y === top || y === bot;
        if (k === K.SHALLOW || k === K.DEEP || k === K.BRIDGE) {
          tiles[y * W + x] = rim ? FIELD.bridge.rail
            : x % 4 === 0 ? FIELD.bridge.gap : FIELD.bridge.deck;
        } else {
          tiles[y * W + x] = rim ? FIELD.dirtEdge : dirtTone(x, y);
        }
      }
    }
  }
}

// Classify first, then rim: a pixel is foam because it is water with dry land
// next to it, which is exactly 1px thick however steep the shore runs. Picking
// foam by a distance threshold instead gives a band that fattens and thins with
// the slope, and it is that, not the tile grid, that reads as mush.
function paintLake(tiles, W, H, lake) {
  if (!lake.rx) return;
  const x0 = Math.max(0, Math.floor(lake.cx - lake.rx - 7));
  const x1 = Math.min(W, Math.ceil(lake.cx + lake.rx + 8));
  const y0 = Math.max(0, Math.floor(lake.y0)), y1 = Math.min(H, Math.ceil(lake.y1));
  const bw = x1 - x0, bh = y1 - y0;
  if (bw <= 0 || bh <= 0) return;
  const lvl = new Int8Array(bw * bh);      // 0 land 1 sand 2 shallow 3 deep
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const d = lake.dist(x + 0.5, y + 0.5);
      lvl[(y - y0) * bw + (x - x0)] = d > 1.22 ? 0 : d > 0.99 ? 1 : d > 0.66 ? 2 : 3;
    }
  }
  const at = (x, y) => (x < x0 || y < y0 || x >= x1 || y >= y1
    ? 0 : lvl[(y - y0) * bw + (x - x0)]);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const L = at(x, y);
      if (!L) continue;
      const lower = at(x - 1, y) < L || at(x + 1, y) < L ||
                    at(x, y - 1) < L || at(x, y + 1) < L;
      tiles[y * W + x] =
        L === 1 ? (lower ? FIELD.sandLo : sandTone(x, y)) :
        L === 2 ? (lower ? FIELD.foam : waterTone(x, y, false)) :
                  (lower ? FIELD.water[1] : waterTone(x, y, true));
    }
  }
}

// One call, everything the field needs: the pixels, plus the kind map so the
// scenery pass can ask "is this grass?" instead of re-deriving the geometry.
function bakeGround(world, W, H) {
  const TW = Math.ceil(W / T), TH = Math.ceil(H / T);
  const { kind, ramps, roads, lake } = buildKinds(world, TW, TH, W);
  const tiles = rasterize(kind, TW, TH, W, H);
  paintLake(tiles, W, H, lake);
  paintRoads(tiles, kind, W, H, TW, TH, world, roads);
  const kindAt = (x, y) => {
    const tx = (x / T) | 0, ty = (y / T) | 0;
    if (tx < 0 || ty < 0 || tx >= TW || ty >= TH) return -1;
    return kind[ty * TW + tx];
  };
  return { tiles, kind, kindAt, ramps, roads, lake, TW, TH, T };
}

module.exports = { bakeGround, lakeShape, K, T };
