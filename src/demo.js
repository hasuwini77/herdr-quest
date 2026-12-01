"use strict";
// Synthetic herd for `--demo`: no Herdr required, and every state that
// reaches the field is on it at once. Also what the README screenshot is
// made from.

const REALMS = [
  ["api-gateway", ["rate-limiter", "cache-layer", "auth-refactor"]],
  ["web-app", ["dark-mode", "fix-flaky-tests"]],
  ["docs-site", ["typo-sweep"]],
  ["cli-tool", ["flag-parser", "help-text"]],
  ["data-pipeline", ["schema-migrate"]],
  ["mobile-app", ["push-notifs", "offline-sync"]],
];
const CYCLE = ["working", "done", "blocked", "working", "done", "idle"];

function demoAgents(t = 0) {
  const out = [];
  let i = 0;
  for (const [realm, names] of REALMS) {
    for (const name of names) {
      const phase = Math.floor(t / 9000);
      out.push({
        key: `demo:${realm}:${name}`,
        name,
        title: `${name} work in ${realm}`,
        status: CYCLE[(i + phase) % CYCLE.length],
        realm,
        cwd: `/home/dev/${realm}`,
        kind: "claude",
        paneId: `w${i}:p1`,
        workspaceId: `w${i}`,
        focused: i === 2,
        ready: true,
      });
      i++;
    }
  }
  return out;
}

module.exports = { demoAgents };
