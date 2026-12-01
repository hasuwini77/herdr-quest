"use strict";
// Herdr socket client. One request per connection - the server closes the
// socket after answering (subscriptions are the exception, and they are
// per-pane, which is the wrong shape for "watch every agent"). A poll at 1Hz
// costs ~20ms of socket time and zero process spawns, which matters: the
// Herdr maintainers treat sustained server CPU as a defect.

const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

function socketPath() {
  if (process.env.HERDQUEST_SOCKET) return process.env.HERDQUEST_SOCKET;
  const dir = process.env.HERDR_CONFIG_DIR ||
    path.join(os.homedir(), ".config", "herdr");
  return path.join(dir, "herdr.sock");
}

const coded = (msg, code) => Object.assign(new Error(msg), { code });

function request(method, params = {}, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(socketPath());
    let buf = "";
    let settled = false;
    const done = (err, val) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      err ? reject(err) : resolve(val);
    };
    // Coded like the errno failures, so the caller can tell all three apart
    // without matching on message text.
    const timer = setTimeout(() => done(coded("herdr socket timeout", "ETIMEDOUT")), timeoutMs);
    sock.setEncoding("utf8");
    sock.on("connect", () => {
      sock.write(JSON.stringify({ id: "hq", method, params }) + "\n");
    });
    sock.on("data", (chunk) => {
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      clearTimeout(timer);
      try {
        const msg = JSON.parse(buf.slice(0, nl));
        if (msg.error) done(new Error(msg.error.message || msg.error.code));
        else done(null, msg.result);
      } catch (e) { done(e); }
    });
    sock.on("error", (e) => { clearTimeout(timer); done(e); });
    sock.on("close", () => { clearTimeout(timer); done(coded("herdr closed the socket", "ECLOSED")); });
  });
}

const STATES = new Set(["idle", "working", "blocked", "done", "unknown"]);

// Flatten the wire shape into just what the world needs, and give every agent
// a stable key so an actor survives a rename or a status flip.
function normalise(list) {
  return (list || []).map((a) => {
    const cwd = a.cwd || a.foreground_cwd || "";
    const realm = cwd ? path.basename(cwd) : "elsewhere";
    const status = STATES.has(a.agent_status) ? a.agent_status : "unknown";
    const title = a.terminal_title_stripped || a.terminal_title || "";
    return {
      key: a.pane_id || a.terminal_id || `${realm}:${a.name || title}`,
      name: a.name || shortTitle(title) || a.agent || "agent",
      title,
      status,
      realm,
      cwd,
      kind: a.agent || "agent",
      paneId: a.pane_id,
      tabId: a.tab_id,
      workspaceId: a.workspace_id,
      focused: !!a.focused,
      ready: a.interactive_ready !== false,
    };
  });
}

function shortTitle(t) {
  if (!t) return "";
  const words = t.split(/\s+/).filter(Boolean).slice(0, 3).join(" ");
  return words.length > 22 ? words.slice(0, 21) + "…" : words;
}

const agentList = async () => normalise((await request("agent.list")).agents);
const focusAgent = (target) => request("agent.focus", { target });
const ping = () => request("ping", {});

module.exports = { request, agentList, focusAgent, ping, normalise, socketPath };
