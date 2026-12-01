"use strict";
// herdquest - your Herdr agents as an RPG party.

const { Screen } = require("./screen.js");
const { World } = require("./world.js");
const { VISIBLE_DEFAULT, STATE_ORDER } = require("./palette.js");
const { parseClock } = require("./daylight.js");
const { drawFrame } = require("./render.js");
const herdr = require("./herdr.js");
const { demoAgents } = require("./demo.js");

const VERSION = require("../package.json").version;

function parseArgs(argv) {
  const o = {
    fps: 12, poll: 1000, demo: false, snapshot: 0, cols: 0, rows: 0,
    warm: 0, help: false, version: false, all: false, time: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    switch (a) {
      case "-h": case "--help": o.help = true; break;
      case "-V": case "--version": o.version = true; break;
      case "--demo": o.demo = true; break;
      case "--all": o.all = true; break;
      case "--time": o.time = parseClock(next()); break;
      case "--snapshot": o.snapshot = 1; break;
      case "--frames": o.snapshot = Math.max(1, parseInt(next(), 10) || 1); break;
      case "--warm": o.warm = Math.max(0, parseInt(next(), 10) || 0); o.warmSet = true; break;
      case "--cols": o.cols = parseInt(next(), 10) || 0; break;
      case "--rows": o.rows = parseInt(next(), 10) || 0; break;
      case "--fps": o.fps = Math.max(1, Math.min(30, parseInt(next(), 10) || 12)); break;
      case "--poll": o.poll = Math.max(250, parseInt(next(), 10) || 1000); break;
      default:
        if (a.startsWith("-")) { o.help = true; o.badArg = a; }
    }
  }
  return o;
}

const HELP = `herdquest ${VERSION} — your Herdr agents as an old-school RPG party

  herdquest                 watch the live herd
  herdquest --demo          synthetic herd, no Herdr needed
  herdquest --all           also show idle and unknown agents
  herdquest --snapshot      print one frame and exit (pipe to tools/ansi2png.py)

Options
  --fps N        animation frames per second (default 12)
  --poll MS      how often to ask Herdr for agent state (default 1000)
  --cols/--rows  force a size, for --snapshot
  --frames N     render N snapshot frames
  --warm MS      advance the simulation MS before the first snapshot frame
                 (default: long enough for the herd to walk on; 0 to catch it
                 mid-entrance)
  --time HH:MM   pin the daylight clock (default: your actual clock)

Keys
  ← →   pick a hero          enter  focus that agent's Herdr pane
  ↑ ↓   jump between camps   a      jump to the next blocked agent
  i     show/hide idle       m      show/hide the minimap
  tab   next camp
  p     pause the animation
  r     force a refresh      q      quit

herdquest is a view of Herdr's agent list, so it needs Herdr running — --demo
is the only mode that doesn't. If it can't reach the socket it says which of
the four things went wrong, names the socket, and keeps retrying; it reconnects
on its own without a relaunch. HERDQUEST_SOCKET overrides the path.

The field runs on your wall clock: warm at dawn, neutral at noon, amber at
dusk, blue and firefly-lit at night.

One tiled overworld, one camp per repo, laid out to fit your terminal: the
whole herd on one screen wherever it will go, and the map only grows taller
and scrolls once it genuinely cannot. On a tall terminal the ranks stand on
plateaus with rock faces and a ramp cut through. The minimap and the red edge
arrows only appear when there is something off screen to point at.

Every hero stands in a ring of their own state colour, and each camp's plate
carries its tally: amber is at work on the training dummy, green is done at an
open chest, and a pulsing red ring under a red ! needs you. Idle and unknown
agents stay off the field until 'i'.
`;

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  if (opt.help) { process.stdout.write(HELP); process.exit(opt.badArg ? 2 : 0); }
  if (opt.version) { process.stdout.write(VERSION + "\n"); process.exit(0); }

  const world = new World({
    visible: opt.all ? STATE_ORDER : VISIBLE_DEFAULT,
    time: opt.time,
  });
  // So the field can name the socket it could not reach, rather than making
  // you go and look it up.
  world.socketPath = opt.demo ? null : herdr.socketPath();
  world.pollMs = opt.poll;
  const ui = { selected: null, selIndex: 0, paused: false, showAll: opt.all, fieldRows: 0, snapCamera: true };

  const size = () => ({
    cols: opt.cols || process.stdout.columns || 100,
    rows: opt.rows || process.stdout.rows || 30,
  });
  let { cols, rows } = size();
  const scr = new Screen(cols, rows);

  const pull = async () => {
    if (opt.demo) {
      world.connected = true;
      world.sync(demoAgents(world.now));
      return;
    }
    try {
      world.sync(await herdr.agentList());
      world.connected = true;
      world.lastError = null;
    } catch (e) {
      world.connected = false;
      world.lastError = e.message;
      world.lastErrorCode = e.code || "";
    }
  };

  const syncSelection = () => {
    const list = world.actorList();
    if (!list.length) { ui.selected = null; return; }
    if (ui.selected) {
      const found = list.findIndex((a) => a.key === ui.selected.key);
      if (found >= 0) { ui.selIndex = found; ui.selected = list[found]; return; }
    }
    ui.selIndex = Math.min(ui.selIndex, list.length - 1);
    ui.selected = list[ui.selIndex];
  };

  await pull();
  syncSelection();

  // --- snapshot mode --------------------------------------------------------
  if (opt.snapshot) {
    // Heroes are placed on the first tick and walk on from the map edge, so a
    // snapshot taken before any tick draws the whole herd piled at the origin.
    // Warm far enough for everyone to reach their marks by default - the walk
    // itself is at TRAVEL_SPEED across the map, so it scales with the width.
    // `--warm 0` still catches them mid-entrance.
    if (!opt.warmSet) opt.warm = Math.max(12000, (opt.cols || cols) * 40);
    drawFrame(scr, world, ui);   // establishes room geometry + spawn points
    if (opt.warm) {
      const step = 40;
      for (let t = 0; t < opt.warm; t += step) {
        world.tick(step);
        // Re-poll on the same cadence as the live loop so a warmed snapshot
        // has a populated quest log instead of an empty box.
        if (t % opt.poll < step) await pull();
      }
    }
    for (let f = 0; f < opt.snapshot; f++) {
      syncSelection();
      drawFrame(scr, world, ui);
      process.stdout.write(scr.full());
      if (f < opt.snapshot - 1) { world.tick(1000 / opt.fps); process.stdout.write("\n"); }
    }
    process.exit(0);
  }

  // --- interactive ----------------------------------------------------------
  const out = process.stdout;
  out.write("\x1b[?1049h\x1b[?25l");            // alt screen, hide cursor
  const restore = () => out.write("\x1b[?25h\x1b[?1049l\x1b[0m");
  const quit = (code = 0) => { restore(); process.exit(code); };
  process.on("exit", restore);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => quit(0));

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (key) => onKey(key));
  }

  process.stdout.on("resize", () => {
    const s = size();
    scr.resize(s.cols, s.rows);
    world.field = null;
    world.view = { w: 0, h: 0 };
    ui.snapCamera = true;
    scr.markAllDirty();
  });

  function move(delta) {
    const list = world.actorList();
    if (!list.length) return;
    ui.selIndex = (ui.selIndex + delta + list.length) % list.length;
    ui.selected = list[ui.selIndex];
    follow();
  }
  // Snap rather than glide when the jump was deliberate.
  function follow() { ui.snapCamera = true; }
  function moveCamp(delta) {
    const camps = world.campList().filter((c) => c.actors.length);
    if (!camps.length) return;
    const cur = ui.selected ? camps.findIndex((c) => c.name === ui.selected.agent.realm) : 0;
    const next = camps[(Math.max(0, cur) + delta + camps.length) % camps.length];
    ui.selected = next.actors[0];
    follow();
  }
  function nextBlocked() {
    const list = world.actorList();
    const start = ui.selIndex + 1;
    for (let i = 0; i < list.length; i++) {
      const a = list[(start + i) % list.length];
      if (a.status === "blocked") { ui.selected = a; follow(); return; }
    }
  }

  async function onKey(key) {
    switch (key) {
      case "q": case "\x03": case "\x1b": return quit(0);
      case "p": ui.paused = !ui.paused; break;
      case "r": await pull(); break;
      case "a": case "!": nextBlocked(); break;
      case "\t": moveCamp(1); break;
      case "m": ui.hideMinimap = !ui.hideMinimap; break;
      case "i":
        ui.showAll = !ui.showAll;
        world.visible = new Set(ui.showAll ? STATE_ORDER : VISIBLE_DEFAULT);
        await pull();
        break;
      case "\x1b[C": move(1); break;      // right
      case "\x1b[D": move(-1); break;     // left
      case "\x1b[B": moveCamp(1); break; // down
      case "\x1b[A": moveCamp(-1); break;// up
      case "\r": case "\n":
        if (ui.selected && ui.selected.agent.paneId && !opt.demo) {
          try {
            await herdr.focusAgent(ui.selected.agent.paneId);
            world.log("join", ui.selected, "you travelled to their pane");
          } catch (e) {
            world.log("unknown", ui.selected, `could not focus: ${e.message}`);
          }
        }
        break;
    }
  }

  const frameMs = 1000 / opt.fps;
  let last = Date.now();
  setInterval(async () => { await pull(); }, opt.poll);
  setInterval(() => {
    const now = Date.now();
    const dt = Math.min(250, now - last);
    last = now;
    if (!ui.paused) world.tick(dt);
    syncSelection();
    drawFrame(scr, world, ui);
    const patch = scr.flush();
    if (patch) out.write(patch);
  }, frameMs);
}

main().catch((e) => {
  process.stdout.write("\x1b[?25h\x1b[?1049l\x1b[0m");
  console.error("herdquest: " + (e && e.stack || e));
  process.exit(1);
});
