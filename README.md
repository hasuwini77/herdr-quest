# herdquest

[![test](https://github.com/hasuwini77/herdr-quest/actions/workflows/test.yml/badge.svg)](https://github.com/hasuwini77/herdr-quest/actions/workflows/test.yml)

Your [Herdr](https://herdr.dev) agents, as an RPG party on one shared field —
in the terminal.

Type `herdquest` the way you type `btop`. It is one continuous tiled overworld
— grass, winding dirt paths, a lake with a sand shore and a plank bridge over
it, and plateaus with rock faces and ramps cut through them when there is room
— and it is laid out **to fit your terminal**. The whole herd goes on one
screen wherever it will go; the map only grows taller and starts scrolling once
it genuinely cannot. Every repo pitches a camp on it (**never in the water**);
every agent that wants something from you walks out and stands in it. Change an
agent's cwd and its hero **walks to the new camp**, out to the road, along it,
down the ramp and in. What a hero is *doing* is what the agent *is* doing, so
you can read the whole herd from across the desk without parsing a line of text.

Every hero stands in a **ring of their own state colour** and every camp's
nameplate carries its **tally** — `api-gateway ⚠1 ◆1 ✓1` — so the mix of the
herd is one glance, not a count. When the map does have to scroll, the camera
follows whoever you have selected, a **minimap** appears in the corner showing
every camp coloured by its worst state, and any blocked agent that scrolled off
gets a **flashing red arrow** at the screen edge pointing at it. Both stay out
of the way entirely when everything already fits.

The field runs on **your wall clock**: warm at dawn, neutral at noon, amber at
dusk, and blue and firefly-lit at night. `--time 23:00` pins it.

![herdquest demo: heroes beating training dummies, one blocked agent under a red exclamation mark](docs/demo.gif)

![herdquest at night](docs/night.png)

![herdquest](docs/screenshot.png)

## The two rules

**1. Only the agents that matter are on the field.** Working, done, blocked.
Idle and unknown agents are counted in the header with a `*` and stay off the
grass until you press `i` (or start with `--all`). Twelve idle sessions
wandering about is exactly the noise this is meant to cut through.

**2. Motion is never decoration — position and action *are* the status.**

| Herdr `agent_status` | What you see |
|---|---|
| `working` | beating a straw training dummy with a sword or staff, straw flying |
| `done` | standing at an open chest of gold, arms up |
| `blocked` | **comes downstage to the front of camp, jumps under a huge red `!`, ring pulsing, and the camp's name turns red** |
| `idle` | *(hidden)* wanders its camp |
| `unknown` | *(hidden)* drifts as a washed-out ghost |

A gold crown marks whichever pane Herdr currently has focused. Each camp's tent
colour, and each hero's class, hair, tunic and weapon, are hashed from the repo
and agent name — stable across runs, so you learn to recognise them.

Every material on a hero — hair, headgear, tunic, skin, trousers — carries a
highlight and a shade tone lit from the upper left. Underneath them the ground
is a **tile map**, not a noise field: a small set of hand-drawn 4x4 motifs on a
grid, with a hard one-pixel rim wherever two materials meet. Paths and
shorelines are drawn over that at full pixel resolution, because a curve
quantised to four-pixel steps reads as a staircase rather than as sharp. Then
tree groves, ponds that glint, a lake with a beach and a foam line, a bridge,
and butterflies — fireflies after dark — that don't cost a single byte of
state.

## Try it in 10 seconds (no Herdr needed)

```sh
git clone https://github.com/hasuwini77/herdr-quest.git
cd herdr-quest && ./bin/herdquest --demo
```

A synthetic herd with every state on the field at once. Press `q` to quit.

## Install

```sh
git clone https://github.com/hasuwini77/herdr-quest.git
cd herdr-quest && ./install.sh       # symlinks ~/.local/bin/herdquest
herdquest
```

No build step, no dependencies — Node 18+ and a truecolor terminal is the whole
list. `./install.sh` only makes a symlink; nothing is copied or compiled.

Optionally register it as a Herdr plugin, which adds an **Open herdquest**
action to the workspace menu:

```sh
herdr plugin link "$PWD"
herdr plugin action invoke hasuwini77.herdquest.open
```

## Keys

| | |
|---|---|
| `←` `→` | pick a hero |
| `↑` `↓` | jump between camps |
| `enter` | **focus that agent's Herdr pane** — travel to where the work is |
| `a` | jump to the next blocked agent |
| `i` | show / hide idle and unknown |
| `tab` | next camp |
| `m` | show / hide the minimap |
| `p` | pause the animation |
| `r` | force a refresh |
| `q` | quit |

## How it reads the herd

herdquest talks to the Herdr server over its unix socket
(`~/.config/herdr/herdr.sock`) and calls `agent.list` once a second. That is one
short-lived socket connection per poll and **zero process spawns** — animation
runs locally at 12fps and never touches the server. Measured cost: ~1.9ms and
~2.2% of one core per frame at 200x50, including a jump between camps every
few seconds.

`enter` calls `agent.focus`, which is why a pixel hero is also a jump target.

**herdquest needs Herdr running** — it is a view of Herdr's agent list, not a
process manager. `--demo` is the only mode that works without it.

When it can't reach the socket it keeps drawing the empty field and tells you
which of the four things went wrong, names the socket it tried, and says what
to do about it:

| | |
|---|---|
| `ENOENT` | **herdr isn't running** — there is no socket at that path |
| `ECONNREFUSED` | **herdr isn't listening** — the socket is there but nothing is behind it |
| `ETIMEDOUT` | **herdr isn't answering** — it accepted the connection, then went quiet |
| `ECLOSED` | **herdr hung up** — closed mid-request |

The first two tell you to start Herdr; the last two don't, because Herdr *is*
up and merely silent. All four remind you it retries on your `--poll` interval
— you never have to quit and relaunch — and offer `herdquest --demo` as the
escape hatch. It reconnects on its own the moment Herdr is back.

![herdquest with herdr down](docs/offline.png)

`HERDQUEST_SOCKET` overrides the path; `HERDR_CONFIG_DIR` is honoured too.

## Options

```
herdquest --demo          synthetic herd, no Herdr needed
herdquest --all           also show idle and unknown agents
herdquest --snapshot      print one frame and exit
herdquest --fps N         animation rate (default 12)
herdquest --poll MS       how often to ask Herdr (default 1000)
herdquest --cols/--rows   force a size, for snapshots
herdquest --warm MS       advance the simulation before snapshotting
herdquest --time HH:MM    pin the daylight clock
```

## Development

```sh
npm test                                          # no deps, plain node
./bin/herdquest --demo --snapshot --cols 200 --rows 50 --warm 16000 \
  | tools/ansi2png.py out.png --cell 8x16         # look at the art
```

`tools/ansi2png.py` rasterises a frame exactly as a terminal would — block
glyphs are painted as rectangles, not font glyphs — which is how the pixel art
gets reviewed without a human in front of the terminal. `--crop col,row,w,h`
zooms in.

The renderer is a cell grid where each cell can hold text *or* two pixels
(`▀` with foreground = top pixel, background = bottom). `src/terrain.js` bakes
the ground once per layout — a kind per tile, then a raster pass that paints
each tile's motif and rims it against its neighbours, then a refinement pass
that redraws roads and shorelines per pixel — and the camera blits only the
slice you can see. Camps are shelf-packed to exactly the width their party
needs and wrap onto the next plateau; the band between ranks is then chosen to
be as wide as will still fit the whole herd on screen, and the lake takes
whatever width the last rank left over. `tests/run.js` asserts that a camp is
measured exactly as wide as it is drawn, that camps never overlap and never
stand in the lake, that two heroes in one camp never stand in the same place,
that an agent which changes repo actually walks there via a road, that every
sprite key resolves against the palette that sprite is drawn with, and that the
incremental ANSI patch stream is identical to a full repaint.

MIT.
