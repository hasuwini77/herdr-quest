"use strict";
// Plain node, no test runner. `npm test` or `node tests/run.js`.
const assert = require("node:assert");
const { Screen } = require("../src/screen.js");
const { World, Camp, HERO_W } = require("../src/world.js");
const { drawFrame, fieldPal, campPal, chestPal, actorPal, noticeLines } = require("../src/render.js");
const { demoAgents } = require("../src/demo.js");
const A = require("../src/art.js");

let failures = 0;
function test(name, fn) {
  try { fn(); process.stdout.write(`  ok  ${name}\n`); }
  catch (e) { failures++; process.stdout.write(`FAIL  ${name}\n      ${e.message}\n`); }
}
const newUi = () => ({ selected: null, selIndex: 0, paused: false, showAll: false, snapCamera: true });

// A terminal model just complete enough to replay what flush() emits, so the
// incremental path can be proved equal to a full repaint.
function applyPatch(model, patch, cols) {
  let fg = 0xcdd6f4, bg = 0x1e1e2e, at = 0, r = 0, c = 0, i = 0;
  while (i < patch.length) {
    if (patch[i] === "\x1b" && patch[i + 1] === "[") {
      const mEnd = patch.indexOf("m", i), hEnd = patch.indexOf("H", i);
      const stop = [mEnd, hEnd].filter((v) => v > i).sort((a, b) => a - b)[0];
      const body = patch.slice(i + 2, stop);
      if (patch[stop] === "H") {
        const [rr, cc] = body.split(";").map(Number);
        r = rr - 1; c = cc - 1;
      } else {
        const parts = body.split(";").filter((p) => p !== "").map(Number);
        if (!parts.length || parts[0] === 0) { fg = 0xcdd6f4; bg = 0x1e1e2e; at = 0; }
        else if (parts[0] === 1) at |= 1;
        else if (parts[0] === 2) at |= 2;
        else if (parts[0] === 38 && parts[1] === 2) fg = (parts[2] << 16) | (parts[3] << 8) | parts[4];
        else if (parts[0] === 48 && parts[1] === 2) bg = (parts[2] << 16) | (parts[3] << 8) | parts[4];
      }
      i = stop + 1;
      continue;
    }
    model[r * cols + c] = { ch: patch[i], fg, bg, at };
    c++; i++;
  }
}

const snapshotCells = (scr) => Array.from({ length: scr.cols * scr.rows }, (_, i) =>
  ({ ch: scr.ch[i], fg: scr.fg[i], bg: scr.bg[i], at: scr.at[i] }));

test("prop art is rectangular", () => {
  const groups = {
    TENT: A.TENT, DUMMY: A.DUMMY, CHEST_SHUT: A.CHEST_SHUT, CHEST_OPEN: A.CHEST_OPEN,
    TREE: A.TREE, TREE_SMALL: A.TREE_SMALL, BUSH: A.BUSH, ROCK: A.ROCK, FLOWER: A.FLOWER, TUFT: A.GRASS_TUFT,
    BUBBLE_ALERT: A.BUBBLE_ALERT, BUBBLE_SLEEP: A.BUBBLE_SLEEP, CROWN: A.CROWN, SLASH: A.SLASH,
    ...Object.fromEntries(A.FIRE.map((f, i) => [`FIRE${i}`, f])),
    ...Object.fromEntries(Object.entries(A.WEAPON).map(([k, v]) => [`WEAPON_${k}`, v])),
  };
  for (const [name, rows] of Object.entries(groups)) {
    const widths = new Set(rows.map((r) => r.length));
    assert.equal(widths.size, 1, `${name} has ragged rows: ${[...widths]}`);
  }
});

// Checking against the real palettes, not a hand-kept list, is what catches a
// sprite key that silently resolves to nothing (or to the wrong material - the
// open chest once rendered its gold in the field's straw colour).
const keysOf = (rows) => new Set(rows.join("").split("").filter((c) => c !== "."));
const assertCovered = (name, rows, pal) => {
  for (const key of keysOf(rows)) {
    assert.ok(pal[key] !== undefined && pal[key] !== null,
      `${name} uses '${key}', which its palette does not define`);
  }
};

test("every prop resolves against the palette it is drawn with", () => {
  const camp = { color: { cloth: 1, shade: 2, pennant: 3 } };
  const cases = [
    ["TENT", A.TENT, campPal(camp)],
    ["DUMMY", A.DUMMY, fieldPal()],
    ["CHEST_SHUT", A.CHEST_SHUT, chestPal()],
    ["CHEST_OPEN", A.CHEST_OPEN, chestPal()],
    ["TREE", A.TREE, fieldPal()], ["TREE_SMALL", A.TREE_SMALL, fieldPal()],
    ["BUSH", A.BUSH, fieldPal()],
    ["ROCK", A.ROCK, fieldPal()], ["FLOWER", A.FLOWER, fieldPal()],
    ["GRASS_TUFT", A.GRASS_TUFT, fieldPal()],
    ...A.POND.map((f, i) => [`POND${i}`, f, fieldPal()]),
  ];
  for (const [name, rows, pal] of cases) assertCovered(name, rows, pal);
});

test("every hero variant is 12x18 and uses only known palette keys", () => {
  const pal = actorPal({ skin: { body: 1, trim: 2, hair: 3, hat: 4, skin: 5 } }, false);
  const keys = new Set(Object.keys(pal));
  for (const cls of A.CLASSES) {
    assert.ok(A.WEAPON[A.CLASS_WEAPON[cls]], `${cls} has no weapon`);
    for (const pose of Object.keys(A.POSE)) {
      for (const shut of [false, true]) {
        const rows = A.heroSprite(cls, pose, { shut });
        assert.equal(rows.length, A.HERO_H, `${cls}/${pose} height`);
        for (const row of rows) {
          assert.equal(row.length, A.HERO_W, `${cls}/${pose} width`);
          for (const ch of row) {
            if (ch !== ".") assert.ok(keys.has(ch), `${cls}/${pose} unknown key '${ch}'`);
          }
        }
      }
    }
  }
});

test("only working, done and blocked reach the field by default", () => {
  const world = new World();
  world.setViewport(200, 86);
  world.sync(demoAgents(0));
  for (const a of world.actors.values()) {
    assert.ok(["working", "done", "blocked"].includes(a.status), `${a.status} leaked onto the field`);
  }
  const hidden = world.counts.idle + world.counts.unknown;
  assert.ok(hidden > 0, "the fixture should have something to hide");
  assert.equal(world.actors.size, world.counts.working + world.counts.done + world.counts.blocked);
});

test("--all puts everyone on the field", () => {
  const world = new World({ visible: ["working", "done", "blocked", "idle", "unknown"] });
  world.setViewport(200, 86);
  const agents = demoAgents(0);
  world.sync(agents);
  assert.equal(world.actors.size, agents.length);
});

test("a camp is measured exactly as wide as it is drawn", () => {
  const world = new World();
  world.setViewport(220, 90);
  world.sync(demoAgents(0));
  for (const camp of world.campList()) {
    const spots = camp.layout();
    assert.equal(camp.rect.w, Camp.widthFor(camp.actors), `${camp.name} width disagrees`);
    for (const [key, spot] of spots.heroes) {
      const blocked = camp.actors.find((a) => a.key === key).status === "blocked";
      if (blocked) continue;   // blocked agents deliberately come downstage
      assert.ok(spot.x >= camp.rect.x - 1,
        `${camp.name}/${key} starts left of its camp (${spot.x} < ${camp.rect.x})`);
      assert.ok(spot.x + HERO_W <= camp.rect.x + camp.rect.w + 1,
        `${camp.name}/${key} runs past its camp`);
    }
  }
});

test("camps pack without overlapping each other", () => {
  for (const [w, h] of [[120, 60], [200, 86], [260, 100], [90, 44]]) {
    const world = new World();
    world.setViewport(w, h);
    world.sync(demoAgents(0));
    const camps = world.campList();
    for (let i = 0; i < camps.length; i++) {
      for (let j = i + 1; j < camps.length; j++) {
        const a = camps[i], b = camps[j];
        if (a.rank !== b.rank) continue;
        const hit = a.rect.x < b.rect.x + b.rect.w && b.rect.x < a.rect.x + a.rect.w &&
                    a.rect.y < b.rect.y + b.rect.h && b.rect.y < a.rect.y + a.rect.h;
        assert.ok(!hit, `${a.name} overlaps ${b.name} at ${w}x${h}`);
      }
      assert.ok(camps[i].rect.x + camps[i].rect.w <= w, `${camps[i].name} runs off the field`);
    }
  }
});

test("incremental flush equals a full repaint", () => {
  const world = new World();
  world.connected = true;
  world.setViewport(120, 40);
  world.sync(demoAgents(0));
  const scr = new Screen(120, 34);
  const ui = newUi();
  const model = Array.from({ length: scr.cols * scr.rows },
    () => ({ ch: " ", fg: -1, bg: -1, at: 0 }));
  for (let frame = 0; frame < 12; frame++) {
    world.tick(90);
    const list = world.actorList();
    ui.selected = list[frame % list.length];
    drawFrame(scr, world, ui);
    const expect = snapshotCells(scr);
    applyPatch(model, scr.flush(), scr.cols);
    for (let i = 0; i < expect.length; i++) {
      assert.deepEqual(
        { ch: model[i].ch, fg: model[i].fg, bg: model[i].bg, at: model[i].at },
        expect[i], `frame ${frame} cell ${i}`);
    }
  }
});

test("a resize never draws outside the buffer", () => {
  const world = new World();
  world.connected = true;
  const ui = newUi();
  for (const [c, r] of [[80, 24], [40, 12], [300, 80], [20, 8], [200, 50]]) {
    const scr = new Screen(c, r);
    world.field = null;
    world.view = { w: 0, h: 0 };
    world.sync(demoAgents(0));
    drawFrame(scr, world, ui);
    world.tick(120);
    drawFrame(scr, world, ui);
    assert.equal(scr.ch.length, scr.cols * scr.rows);
    assert.ok(scr.ch.every((x) => typeof x === "string" && Array.from(x).length === 1));
  }
});

test("the quest log records hidden agents too, once per transition", () => {
  const world = new World();
  world.setViewport(200, 86);
  const base = demoAgents(0).slice(0, 4);
  world.sync(base);
  const start = world.feed.length;
  world.sync(base);
  assert.equal(world.feed.length, start, "no churn when nothing changed");
  const idled = base.map((a, i) => (i === 0 ? { ...a, status: "idle" } : a));
  world.sync(idled);
  assert.equal(world.feed.length, start + 1, "one entry per transition");
  assert.equal(world.feed.at(-1).kind, "idle");
  assert.ok(!world.actors.has(base[0].key), "an idled agent leaves the field");
});

test("nobody pitches a tent in the lake", () => {
  // The lake now takes whatever the last rank of camps left over, so a very
  // full herd legitimately gets none - but not every size may come up dry.
  let placed = 0;
  for (const [w, h] of [[120, 60], [178, 78], [240, 96]]) {
    const world = new World();
    world.setViewport(w, h);
    // Enough camps to fill several plateaus and reach the water.
    world.sync(Array.from({ length: 14 }, (_, i) => ({
      key: `k${i}`, name: `a${i}`, title: "", status: i % 2 ? "working" : "done",
      realm: `repo-${i}`, cwd: `/r${i}`, kind: "claude", paneId: `w:p${i}`,
      focused: false, ready: true,
    })));
    const lake = world.lake;
    if (lake) placed++;
    for (const camp of world.campList()) {
      assert.ok(!world.hitsLake(lake, camp.rect.x, camp.rect.y, camp.rect.w),
        `${camp.name} is standing in the water at ${w}x${h}`);
      assert.ok(camp.rect.x + camp.rect.w <= world.map.w,
        `${camp.name} runs off the map at ${w}x${h}`);
    }
  }
  assert.ok(placed > 0, "no size found room for water at all");
});

test("an agent that changes repo walks there along the roads", () => {
  const world = new World();
  world.connected = true;
  world.setViewport(120, 60);
  const agents = Array.from({ length: 8 }, (_, i) => ({
    key: `k${i}`, name: `a${i}`, title: "", status: "working",
    realm: `repo-${i}`, cwd: `/r${i}`, kind: "claude", paneId: `w:p${i}`,
    focused: false, ready: true,
  }));
  world.sync(agents);
  for (let i = 0; i < 400; i++) world.tick(50);
  const traveller = world.actors.get("k0");
  const startRank = world.camps.get("repo-0").rank;
  const target = world.campList().find((c) => c.rank !== startRank);
  assert.ok(target, "the herd spans more than one plateau");

  const before = world.feed.length;
  world.sync(agents.map((a) => (a.key === "k0"
    ? { ...a, realm: target.name, cwd: `/${target.name}` } : a)));
  assert.ok(world.feed.slice(before).some((e) => /set out for/.test(e.text)),
    "the departure is logged");

  const roads = new Set(Array.from({ length: world.rankCount }, (_, r) => world.roadY(r)));
  let usedARoad = false;
  for (let i = 0; i < 900; i++) {
    world.tick(50);
    for (const ry of roads) if (Math.abs(traveller.y - ry) < 1.5) usedARoad = true;
  }
  assert.ok(usedARoad, "the traveller went via a road rather than cross-country");
  assert.equal(traveller.route, null, "the journey finished");
  const spot = target.layout().heroes.get("k0");
  assert.ok(Math.hypot(traveller.x - spot.x, traveller.y - spot.y) < 2,
    `arrived at its spot (at ${traveller.x.toFixed(0)},${traveller.y.toFixed(0)} vs ${spot.x},${spot.y})`);
  assert.ok(world.feed.some((e) => /arrived at/.test(e.text)), "the arrival is logged");
});

test("the field is lit by the wall clock", () => {
  const { tintAt, phaseAt, parseClock } = require("../src/daylight.js");
  assert.equal(tintAt(parseClock("12:00")).amount, 0, "noon is untinted");
  assert.ok(tintAt(parseClock("23:00")).amount > 0.4, "night is dark");
  assert.equal(phaseAt(parseClock("02:00")), "night");
  assert.equal(phaseAt(parseClock("06:00")), "dawn");
  assert.equal(phaseAt(parseClock("13:00")), "day");
  assert.equal(phaseAt(parseClock("19:00")), "dusk");
  const night = new World({ time: parseClock("23:00") });
  night.setViewport(120, 60);
  assert.equal(night.phase, "night");
  assert.ok(night.tint.amount > 0.4);
});

test("an empty field says why it is empty, and what to do", () => {
  const text = (w) => noticeLines(w).map((l) => l[0]).join("\n");

  const quiet = text({ connected: true });
  assert.ok(!/herdr/i.test(quiet), "a quiet herd must not look like a failure");

  const sock = "/home/x/.config/herdr/herdr.sock";
  for (const [code, up] of [["ENOENT", false], ["ECONNREFUSED", false],
                            ["ETIMEDOUT", true], ["ECLOSED", true]]) {
    const t = text({ connected: false, lastErrorCode: code, socketPath: sock, pollMs: 1000 });
    assert.ok(t.includes(sock) || t.includes("herdr.sock"), `${code} names the socket`);
    assert.ok(/--demo/.test(t), `${code} offers the escape hatch`);
    assert.ok(/retr|trying|reconnect/i.test(t), `${code} says it keeps trying`);
    // Telling you to start herdr when herdr is up and merely silent is wrong.
    assert.equal(/start herdr/.test(t), !up, `${code} gives the right instruction`);
  }

  // An unrecognised failure still has to say something, not go blank.
  const odd = text({ connected: false, lastError: "kaboom", socketPath: sock, pollMs: 1000 });
  assert.ok(odd.includes("kaboom"), "an unknown error is still reported");

  // A long socket path must not stretch the panel off the screen.
  const long = text({ connected: false, lastErrorCode: "ENOENT", pollMs: 1000,
                      socketPath: "/tmp/" + "d".repeat(120) + "/herdr.sock" });
  for (const line of long.split("\n")) assert.ok(line.length <= 72, "line fits: " + line.length);
});

test("two heroes in a camp never stand in the same place", () => {
  // The front rank used to be centred on the camp regardless of who was
  // already standing there, so one alert plus one worker drew two people on
  // top of each other.
  const mixes = [
    ["blocked", "working"], ["blocked", "done"], ["blocked", "working", "done"],
    ["blocked", "blocked", "working"], ["working", "working", "done", "done"],
    ["blocked", "blocked", "blocked"],
  ];
  for (const mix of mixes) {
    const spots = [...Camp.plan(mix.map((status, i) => ({ key: `k${i}`, status })), 0, 40)
      .heroes.values()];
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        const a = spots[i], b = spots[j];
        const overlapX = Math.min(a.x, b.x) + HERO_W - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y, b.y) + 18 - Math.max(a.y, b.y);
        assert.ok(overlapX <= 2 || overlapY <= 6,
          `[${mix}] heroes ${i}/${j} overlap by ${overlapX}x${overlapY}`);
      }
    }
  }
});

test("blocked agents leave the rank and come downstage", () => {
  const world = new World();
  world.connected = true;
  world.setViewport(200, 86);
  const agents = [
    { key: "a", name: "stuck", title: "", status: "blocked", realm: "r", cwd: "/r", kind: "claude", paneId: "w:p1", focused: false, ready: true },
    { key: "b", name: "busy", title: "", status: "working", realm: "r", cwd: "/r", kind: "claude", paneId: "w:p2", focused: false, ready: true },
  ];
  world.sync(agents);
  for (let i = 0; i < 200; i++) world.tick(50);
  const [stuck, busy] = world.actorList().sort((x, y) => x.agent.name < y.agent.name ? 1 : -1);
  assert.equal(stuck.mode, "act", "reached its spot");
  assert.ok(stuck.y > busy.y, `blocked agent should stand in front (${stuck.y} vs ${busy.y})`);
  assert.equal(world.campList()[0].alarm >= 0, true);
});

process.stdout.write(failures ? `\n${failures} failing\n` : "\nall green\n");
process.exit(failures ? 1 : 0);
