"use strict";
// The simulation. One field, one camp per repo, and only the agents that
// actually want something from you: working, done, blocked. Idle and unknown
// agents are counted in the header but stay off the field unless --all.
//
// The rule that makes this a status board and not a screensaver: an actor's
// position and action ARE its status.
//
//   working  -> stands at the training dummy and swings its weapon
//   done     -> stands at an open chest, arms up, gold spilling out
//   blocked  -> RUNS to the front of the camp, jumps, red "!" bubble
//   idle     -> (hidden by default) wanders the camp
//   unknown  -> (hidden by default) drifts as a ghost

const { hash, campColorFor, skinFor, VISIBLE_DEFAULT } = require("./palette.js");
const { CLASSES, CLASS_WEAPON, HERO_H, HERO_W, TENT, spriteW } = require("./art.js");
const { tintAt, phaseAt } = require("./daylight.js");
const { fbm } = require("./noise.js");

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Camps are shelf-packed left to right and wrap, so a camp is exactly as wide
// as its party needs. A fixed grid either wasted half the field or crushed a
// five-agent repo into a pile.
const CAMP_H = 30;        // name plate, tent, station rank, front rank
const CAMP_MIN_W = 30;
// Ranks of camps sit on plateaus with a band of terrain - cliff face, ramp,
// trees - between them.
//
// v0.5 spent 65px of map on every 18px of hero: a fixed 30px band between
// ranks, plus a camp box with a lot of sky in it. On a normal terminal that
// meant you saw one rank and scrolled for the rest, which is the wrong answer
// for a status board - the whole point is taking the herd in at a glance. So
// the camp box is only as tall as a tent plus a hero, and the band between
// ranks is chosen at pack time: as wide as GAP_MAX when there is room, tighter
// when tightening is what gets the last rank onto the screen. Below GAP_CLIFF
// there is no room for a rock face, so those ranks are separated by the road
// alone.
const GAP_MAX = 28;
const GAP_MIN = 10;
const GAP_CLIFF = 26;
// Headroom above the first rank for name plates and alert bubbles, which hang
// above a hero's head and were being clipped by the header.
const MAP_TOP = 8;
const MAP_BOTTOM = 8;
const HERO_SP = 11;       // heroes in a knot overlap slightly, like a party
const PROP_W = 12;
// The party knots in FRONT of its tent, not on top of it.
//
// Compressing the camp box first buried the tent entirely behind the heroes,
// and a landmark you cannot see is not a landmark - the repo's pennant colour
// is the one thing telling two neighbouring camps apart at a glance. Moving
// the tent to the camp's shoulder fixed that and cost 18 columns per camp,
// which pushed the demo herd from two plateaus to three and started it
// scrolling. Seeing the whole herd at once is worth more than either, so the
// tent stays centred and the camp buys the clearance in height instead: the
// hero rank drops far enough for the tent's peak and pennant to show over it.
const TENT_W = spriteW(TENT), TENT_H = TENT.length;
const TENT_CLEAR = 6;     // how much of the tent shows above the hero heads
// Feet, measured down from the camp anchor. The tent hangs above that anchor,
// so this is exactly the drop that leaves TENT_CLEAR of it showing.
const HERO_DROP = HERO_H - TENT_H + TENT_CLEAR;
const WALK_SPEED = 11;   // px/s
const TRAVEL_SPEED = 34; // crossing the map between camps
const RUN_SPEED = 26;    // blocked agents are in a hurry

class Actor {
  constructor(agent) {
    this.key = agent.key;
    this.agent = agent;
    const h = hash(agent.key + agent.name);
    this.rng = mulberry32(h);
    this.cls = CLASSES[h % CLASSES.length];
    this.weapon = CLASS_WEAPON[this.cls];
    this.skin = skinFor(agent.name + agent.key);
    this.x = 0; this.y = 0;
    this.facing = 1;
    this.placed = false;
    this.status = agent.status;
    this.mode = "walk";
    this.t = h % 5000;      // desync the idle animations
    this.modeT = 0;
    this.statusT = 0;
    this.tx = null; this.ty = null;
    this.lane = 0;
  }

  setStatus(status) {
    if (status === this.status) return false;
    this.status = status;
    this.statusT = 0;
    this.mode = "walk";
    this.modeT = 0;
    this.tx = null;
    return true;
  }
}

class Camp {
  constructor(name) {
    this.name = name;
    this.color = campColorFor(name);
    this.seed = hash(name);
    this.actors = [];
    this.rect = { x: 0, y: 0, w: CAMP_MIN_W, h: CAMP_H };
    this.chestOpen = false;
    this.alarm = 0;
    this.spots = null;
  }

  get anchor() { return { x: this.rect.x + Math.round(this.rect.w / 2), y: this.rect.y + 12 }; }

  // Where the tent is pitched: centred, and behind the party.
  get tent() {
    const a = this.anchor;
    return { x: a.x - Math.round(TENT_W / 2), y: a.y };
  }

  parties() {
    const by = (st) => this.actors.filter((a) => a.status === st);
    return {
      work: by("working"),
      done: by("done"),
      front: by("blocked"),
      loose: this.actors.filter((a) => a.status === "idle" || a.status === "unknown"),
    };
  }

  // One pass computes both the width and the standing positions, so a camp is
  // never measured differently from how it is drawn. Heroes ring their station
  // alternating left/right and facing inward, like a party around a campfire.
  //
  // Blocked heroes are laid out first and get a span of their own. Centring
  // them over the camp instead - which is what "downstage" used to mean - put
  // a hero three pixels in front of another hero eighteen tall, so any camp
  // with one alert and one worker drew two people in the same place.
  static plan(actors, x0, feetY) {
    const by = (st) => actors.filter((a) => a.status === st);
    const work = by("working"), done = by("done"), front = by("blocked");
    const loose = actors.filter((a) => a.status === "idle" || a.status === "unknown");
    const heroes = new Map();
    let x = x0 + 5;
    let dummy = null, chest = null;

    const knot = (list, propW) => {
      if (!list.length) return;
      const left = Math.ceil(list.length / 2), right = Math.floor(list.length / 2);
      const half = Math.round(propW / 2);
      const leftExt = half + 1 + HERO_W + (left - 1) * HERO_SP;
      const sx = x + leftExt;                       // station centre
      list.forEach((actor, i) => {
        const onLeft = i % 2 === 0;
        const step = Math.floor(i / 2);
        heroes.set(actor.key, onLeft
          ? { x: sx - half - 1 - HERO_W - step * HERO_SP, y: feetY + (step % 2) * 2, face: 1 }
          : { x: sx + half + 1 + step * HERO_SP, y: feetY + (step % 2) * 2, face: -1 });
      });
      const rightExt = right ? half + 1 + HERO_W + (right - 1) * HERO_SP : half + 1;
      x = sx + rightExt;
      return sx;
    };

    front.forEach((actor) => {
      heroes.set(actor.key, { x, y: feetY + 4, face: 1 });
      x += HERO_SP + 2;
    });
    if (front.length) x += HERO_W - HERO_SP + 1;

    if (work.length) { const sx = knot(work, PROP_W); dummy = { x: sx - 5, y: feetY - 2 }; x += 3; }
    if (done.length) { const sx = knot(done, PROP_W + 2); chest = { x: sx - 7, y: feetY + 1 }; x += 3; }
    for (const actor of loose) {
      heroes.set(actor.key, { x, y: feetY + 2, face: 1 });
      x += HERO_SP;
    }
    if (loose.length) x += HERO_W - HERO_SP;
    const width = Math.max(CAMP_MIN_W, x + 5 - x0);
    return { width, dummy, chest, heroes };
  }

  static widthFor(actors) { return Camp.plan(actors, 0, 0).width; }

  layout() {
    const key = `${this.rect.x},${this.rect.y},${this.rect.w},` +
      this.actors.map((a) => a.key + a.status).join("|");
    if (this.spots && this.spots.key === key) return this.spots;
    const a = this.anchor;
    this.spots = { key, ...Camp.plan(this.actors, this.rect.x, a.y + HERO_DROP) };
    return this.spots;
  }
}

class World {
  constructor(opts = {}) {
    this.camps = new Map();
    this.actors = new Map();
    this.lastStatus = new Map();
    this.feed = [];
    this.feedMax = opts.feedMax || 200;
    this.particles = [];
    this.counts = { working: 0, done: 0, blocked: 0, idle: 0, unknown: 0 };
    this.visible = new Set(opts.visible || VISIBLE_DEFAULT);
    this.now = 0;
    this.connected = false;
    this.lastError = null;
    this.firstSync = false;
    this.map = { w: 0, h: 0 };
    this.view = { w: 0, h: 0 };
    this.rankCount = 1;
    this.gap = GAP_MAX;
    this.camera = { y: 0, targetY: 0 };
    this.timeOverride = opts.time || null;
    this.tint = { color: 0xffffff, amount: 0 };
    this.phase = "day";
    this.tickClock();
  }

  // The field runs on the wall clock; --time pins it for snapshots.
  clock() { return this.timeOverride || new Date(); }

  tickClock() {
    const d = this.clock();
    this.tint = tintAt(d);
    this.phase = phaseAt(d);
  }

  // Follow a point, but only once it drifts out of the middle of the view, so
  // the camera doesn't twitch every time a hero takes a step.
  lookAt(y, snap) {
    const h = this.view.h;
    const top = this.camera.targetY, bottom = top + h;
    if (snap || y < top + h * 0.32 || y > bottom - h * 0.32) {
      this.camera.targetY = clamp(y - h / 2, 0, this.maxScroll);
    }
    if (snap) this.camera.y = this.camera.targetY;
  }

  tickCamera(dt) {
    // Clamp defensively: the map shrinks when camps leave, and a stale target
    // would otherwise scroll off the end of the world.
    this.camera.targetY = clamp(this.camera.targetY, 0, this.maxScroll);
    this.camera.y = clamp(this.camera.y, 0, this.maxScroll);
    const k = 1 - Math.exp(-dt / 190);
    this.camera.y += (this.camera.targetY - this.camera.y) * k;
    if (Math.abs(this.camera.targetY - this.camera.y) < 0.05) this.camera.y = this.camera.targetY;
  }

  // The viewport is what the terminal gives us; the map is however tall the
  // herd needs. Returns true when the terrain has to be re-baked.
  setViewport(w, h) {
    const changed = this.view.w !== w || this.view.h !== h;
    this.view = { w, h };
    if (changed) {
      for (const a of this.actors.values()) a.placed = false;
      this.packCamps();
    }
    return changed;
  }

  rankTop(r) { return MAP_TOP + r * (CAMP_H + this.gap); }

  rowTops() { return Array.from({ length: this.rankCount }, (_, r) => this.rankTop(r)); }

  // The road along a plateau, and the ramp cut down to the next one. Both the
  // terrain bake and the travelling heroes read these, so they always agree.
  roadY(r) { return this.rankTop(r) + CAMP_H + 3; }

  // Where a plateau ends and its cliff face begins. The road runs first, then
  // a lip, then the rock; the offset is what keeps the road pass from paving
  // straight over the drop.
  cliffTop(r) { return this.roadY(r) + 10; }

  // A taller band gets a taller rock face. Below GAP_CLIFF there is no room
  // for one at all.
  get cliffH() { return Math.max(4, Math.min(12, this.gap - 16)); }

  // A rock face needs a lip, a body and a cast shadow. Squeeze the band below
  // that and the cliff would land on the next rank's tents, so it is dropped
  // and the plateaus meet at the road instead.
  get hasCliff() { return this.gap >= GAP_CLIFF; }

  // The widest band that still gets every rank onto the screen. Ranks that
  // cannot fit at any gap fall back to the tightest one, so scrolling - when
  // it is unavoidable - is as short as the layout allows.
  fitGap(ranks) {
    if (ranks < 2) return GAP_MAX;
    for (let g = GAP_MAX; g > GAP_MIN; g--) {
      if (MAP_TOP + ranks * CAMP_H + (ranks - 1) * g + MAP_BOTTOM <= this.view.h) return g;
    }
    return GAP_MIN;
  }

  rampX(r) {
    const W = Math.max(60, this.map.w || this.view.w);
    return Math.round((fbm(r * 13 + 4, 9, 1398, 1) * 0.6 + 0.2) * (W - 30)) + 8;
  }

  // Waypoints from wherever an actor stands to a spot in another camp: out to
  // the road, along it to the ramp, down or up, then in to the new camp.
  routeTo(actor, fromRank, target, toRank) {
    const pts = [{ x: actor.x, y: this.roadY(fromRank) }];
    let r = fromRank;
    let guard = 0;
    while (r !== toRank && guard++ < 40) {
      const step = toRank > r ? 1 : -1;
      const rx = this.rampX(step > 0 ? r : r - 1) + 9;
      pts.push({ x: rx, y: this.roadY(r) });
      r += step;
      pts.push({ x: rx, y: this.roadY(r) });
    }
    pts.push({ x: target.x, y: this.roadY(r) });
    pts.push({ x: target.x, y: target.y });
    return pts;
  }

  // Shelf packing: camps flow left to right and wrap onto the next plateau.
  // Nothing is ever hidden on a page — the map just gets taller.
  //
  // Two passes: the first learns how many plateaus the herd needs so the lake
  // can be placed, the second flows the camps around the water. Nobody pitches
  // a tent in a lake.
  packCamps() {
    const camps = this.campList();
    const W = Math.max(60, this.view.w);
    this.map = { w: W, h: this.map.h || this.view.h };
    // Camps first, water second.
    //
    // v0.5 placed the lake, then flowed the camps around it. That is circular:
    // the lake sits on the last rank, so moving it moves the camps, and a camp
    // pushed off the end adds a rank, which moves the lake. The two never
    // settled - the map ended up jammed at the minimum gap with its lake
    // hanging off the bottom edge. So the camps are laid out with no water in
    // the way at all, and the lake is then dropped into the space the last
    // rank did not use. If there is no such space, this herd gets no lake.
    this.gap = GAP_MAX;
    this.rankCount = Math.max(1, this.flow(camps, W));
    this.gap = this.fitGap(this.rankCount);
    this.flow(camps, W);
    this.lake = this.makeLake(W, camps);
    const needed = MAP_TOP + this.rankCount * CAMP_H +
      (this.rankCount - 1) * this.gap + MAP_BOTTOM;
    this.map = { w: W, h: Math.max(this.view.h, needed) };

    // The ground is baked from the layout - how many plateaus, how wide the
    // band between them, where the water sits - so a herd that grows or
    // shrinks has to invalidate it. Only a resize did before, which meant an
    // agent arriving could leave camps pitched in a lake that had since moved
    // and roads running through nothing.
    const key = `${W}x${this.map.h}:${this.rankCount}:${this.gap}:` +
      (this.lake ? `${this.lake.cx},${this.lake.cy},${this.lake.rx},${this.lake.ry}` : "dry");
    if (this.terrainKey !== key) {
      this.terrainKey = key;
      this.field = null;
    }
    this.scenerySorted = null;
    this.camera.y = clamp(this.camera.y, 0, this.maxScroll);
    this.camera.targetY = clamp(this.camera.targetY, 0, this.maxScroll);
  }

  flow(camps, W) {
    let x = 2, rank = 0;
    for (const c of camps) {
      const w = Camp.widthFor(c.actors);
      if (x + w > W - 2 && x > 2) { rank++; x = 2; }
      c.rank = rank;
      c.rect = { x, y: this.rankTop(rank), w, h: CAMP_H };
      c.spots = null;
      x += w + 3;
    }
    return rank + 1;
  }

  // Whatever width the last rank of camps did not use becomes water. Null
  // when the last rank is full - a herd that fills the screen has earned the
  // room more than the scenery has.
  makeLake(W, camps) {
    const rank = this.rankCount - 1;
    const used = camps.reduce(
      (m, c) => (c.rank === rank ? Math.max(m, c.rect.x + c.rect.w) : m), 2);
    const free = W - used - 6;
    if (free < 34) return null;
    const rx = Math.min(40, Math.round(free / 2) - 2);
    const cx = used + 3 + rx;
    const ry = Math.max(5, Math.min(9, Math.round((CAMP_H + this.gap) / 2) - 4));
    const cy = this.rankTop(rank) + Math.round(CAMP_H / 2) + 5;
    return {
      cx, cy, rx, ry, rank,
      left: cx - rx - 3, right: cx + rx + 3,
      top: cy - ry - 3, bottom: cy + ry + 3,
    };
  }

  hitsLake(lake, x, y, w) {
    return !!lake && x + w > lake.left && x < lake.right &&
           y + CAMP_H > lake.top && y < lake.bottom;
  }

  get maxScroll() { return Math.max(0, this.map.h - this.view.h); }

  log(kind, actor, text) {
    this.feed.push({
      at: new Date(), kind,
      realm: actor ? actor.agent.realm : "",
      name: actor ? actor.agent.name : "",
      text,
    });
    if (this.feed.length > this.feedMax) this.feed.shift();
  }

  sync(agents) {
    this.counts = { working: 0, done: 0, blocked: 0, idle: 0, unknown: 0 };
    for (const a of agents) this.counts[a.status]++;

    // Log every transition, including for agents that stay off the field, so
    // the quest log is a complete record even when the map is filtered.
    for (const a of agents) {
      const prev = this.lastStatus.get(a.key);
      if (prev && prev !== a.status) {
        this.log(a.status, { agent: a }, STATUS_TEXT[a.status] || a.status);
      }
      this.lastStatus.set(a.key, a.status);
    }
    for (const key of [...this.lastStatus.keys()]) {
      if (!agents.some((a) => a.key === key)) this.lastStatus.delete(key);
    }

    const shown = agents.filter((a) => this.visible.has(a.status));
    const seen = new Set();
    for (const a of shown) {
      seen.add(a.key);
      let actor = this.actors.get(a.key);
      if (!actor) {
        actor = new Actor(a);
        this.actors.set(a.key, actor);
      } else {
        const renamed = actor.agent.name !== a.name;
        const moved = actor.agent.realm !== a.realm;
        const fromCamp = moved ? this.camps.get(actor.agent.realm) : null;
        actor.agent = a;
        if (renamed) actor.skin = skinFor(a.name + a.key);
        actor.setStatus(a.status);
        if (moved && actor.placed) {
          // Walk it. An agent whose cwd changed has actually gone somewhere.
          actor.travelFrom = fromCamp ? fromCamp.rank : 0;
          actor.route = null;
          this.log("join", actor, `set out for ${a.realm}`);
        }
      }
      if (!this.camps.has(a.realm)) this.camps.set(a.realm, new Camp(a.realm));
    }
    for (const key of [...this.actors.keys()]) {
      if (!seen.has(key)) this.actors.delete(key);
    }

    for (const c of this.camps.values()) c.actors = [];
    for (const actor of this.actors.values()) {
      const c = this.camps.get(actor.agent.realm);
      if (c) c.actors.push(actor);
    }
    for (const [name, c] of [...this.camps]) {
      if (!c.actors.length) this.camps.delete(name);
    }

    for (const c of this.camps.values()) {
      c.actors.sort((a, b) => a.agent.name.localeCompare(b.agent.name));
      c.spots = null;
    }
    if (this.view.w) this.packCamps();
    this.firstSync = true;
  }

  campList() {
    return [...this.camps.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  actorList() {
    const out = [];
    for (const c of this.campList()) out.push(...c.actors);
    return out;
  }

  target(actor, camp) {
    const spot = camp.layout().heroes.get(actor.key);
    if (!spot) return null;
    if (actor.status === "idle" || actor.status === "unknown") return null;
    return spot;
  }

  ensurePlaced(actor, camp) {
    if (actor.placed) return;
    const t = camp.layout().heroes.get(actor.key) ||
      { x: camp.anchor.x, y: camp.anchor.y + HERO_DROP };
    actor.x = t.x > this.map.w / 2 ? this.map.w + 4 : -HERO_W - 4;
    actor.y = this.roadY(camp.rank);
    actor.placed = true;
    actor.route = [{ x: t.x, y: this.roadY(camp.rank) }, { x: t.x, y: t.y }];
    actor.travelFrom = camp.rank;
    actor.spawning = true;   // walking on for the first time isn't news
  }

  tick(dt) {
    this.now += dt;
    this.tickClock();
    this.tickCamera(dt);
    for (const camp of this.camps.values()) {
      camp.chestOpen = camp.actors.some((a) => a.status === "done" && a.mode === "act");
      const alarmed = camp.actors.some((a) => a.status === "blocked");
      camp.alarm = alarmed ? Math.sin(this.now / 210) * 0.5 + 0.5 : 0;
      for (const a of camp.actors) {
        this.ensurePlaced(a, camp);
        this.tickActor(a, camp, dt);
      }
    }
    this.tickParticles(dt);
  }

  tickActor(actor, camp, dt) {
    actor.t += dt;
    actor.modeT += dt;
    actor.statusT += dt;

    if (actor.travelFrom !== undefined) {
      const spot = camp.layout().heroes.get(actor.key) ||
        { x: camp.anchor.x, y: camp.anchor.y + HERO_DROP };
      if (!actor.route) actor.route = this.routeTo(actor, actor.travelFrom, spot, camp.rank);
      const next = actor.route[0];
      actor.mode = "walk";
      if (this.stepTo(actor, next.x, next.y, TRAVEL_SPEED, dt)) actor.route.shift();
      if (!actor.route.length) {
        actor.route = null;
        actor.travelFrom = undefined;
        actor.mode = "walk";
        if (!actor.spawning) this.log("join", actor, `arrived at ${camp.name}`);
        actor.spawning = false;
      }
      return;
    }

    const goal = this.target(actor, camp);
    if (goal) {
      const speed = actor.status === "blocked" ? RUN_SPEED : WALK_SPEED;
      const arrived = this.stepTo(actor, goal.x, goal.y, speed, dt);
      if (arrived) {
        if (actor.mode !== "act") { actor.mode = "act"; actor.modeT = 0; }
        actor.facing = goal.face;
        this.actEffects(actor, camp, dt);
      } else {
        actor.mode = "walk";
      }
      return;
    }

    // idle / unknown, only reachable with --all
    const home = camp.layout().heroes.get(actor.key) || { x: camp.anchor.x, y: camp.anchor.y + HERO_DROP };
    if (actor.status === "unknown") {
      actor.mode = "drift";
      actor.x += Math.sin(actor.t / 1500) * 0.1;
      actor.y = home.y + Math.cos(actor.t / 2100) * 2;
      return;
    }
    if (actor.statusT > 90000) { actor.mode = "sleep"; return; }
    if (actor.tx === null || (actor.mode === "pause" && actor.modeT > actor.pauseFor)) {
      actor.tx = home.x + (actor.rng() - 0.5) * 22;
      actor.ty = home.y - 4 + actor.rng() * 8;
      actor.mode = "walk";
      actor.modeT = 0;
    }
    if (actor.mode === "walk" && this.stepTo(actor, actor.tx, actor.ty, WALK_SPEED * 0.7, dt)) {
      actor.mode = "pause";
      actor.modeT = 0;
      actor.pauseFor = 1400 + actor.rng() * 4200;
      actor.tx = null;
    }
  }

  stepTo(actor, tx, ty, speed, dt) {
    const dx = tx - actor.x, dy = ty - actor.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.6) { actor.x = tx; actor.y = ty; return true; }
    const step = (speed * dt) / 1000;
    if (step >= dist) { actor.x = tx; actor.y = ty; return true; }
    actor.x += (dx / dist) * step;
    actor.y += (dy / dist) * step;
    if (Math.abs(dx) > 0.4) actor.facing = dx > 0 ? 1 : -1;
    return false;
  }

  actEffects(actor, camp, dt) {
    if (actor.status === "working") {
      // Straw flies on the strike frame, phase-locked to the swing.
      const period = 700;
      if (actor.modeT % period < dt) {
        this.spawnBurst(actor.x - 4, actor.y - 10, actor.rng, "straw", 6);
      }
    } else if (actor.status === "done" && actor.modeT < 3000) {
      if (Math.floor(actor.modeT / 300) !== Math.floor((actor.modeT - dt) / 300)) {
        this.spawnBurst(actor.x + 12, actor.y - 8, actor.rng, "gold", 3);
      }
    }
  }

  spawnBurst(x, y, rng, kind, n) {
    for (let i = 0; i < n; i++) {
      this.particles.push({
        x, y,
        vx: (rng() - 0.5) * (kind === "straw" ? 30 : 12),
        vy: -8 - rng() * (kind === "straw" ? 18 : 12),
        life: kind === "straw" ? 300 + rng() * 260 : 900 + rng() * 500,
        age: 0, kind, hue: Math.floor(rng() * 4),
      });
    }
  }

  tickParticles(dt) {
    const s = dt / 1000;
    const keep = [];
    for (const p of this.particles) {
      p.age += dt;
      if (p.age >= p.life) continue;
      p.x += p.vx * s;
      p.y += p.vy * s;
      p.vy += (p.kind === "straw" ? 60 : 20) * s;
      keep.push(p);
    }
    this.particles = keep;
  }
}

const STATUS_TEXT = {
  working: "took up arms",
  done: "opened the chest — quest complete",
  blocked: "NEEDS YOU — waiting at the camp",
  idle: "made camp",
  unknown: "faded out of sight",
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

module.exports = {
  World, Camp, Actor, CAMP_H, CAMP_MIN_W, HERO_SP, HERO_H, HERO_W,
  GAP_MAX, GAP_MIN, GAP_CLIFF, MAP_TOP, MAP_BOTTOM, clamp, mulberry32,
};
