#!/usr/bin/env node
// AI-OFFICE Stop hook for Antigravity.
//
// Runs with cwd = plugin root (e.g. <ws>/.agents/plugins/ai-office or a global
// install). Reads the Antigravity Stop event JSON on stdin and writes a decision
// on stdout, then exits 0. Contract: https://antigravity.google/docs/hooks
//   - `decision: "continue"` keeps the agent working; `reason` is injected as a
//     system message. Anything else (here `{}`) allows the stop.
//
// This is a REAL gate check, not a no-op that fakes a guarantee:
//   1. Look for `.oficina/state.json` from each of the event's `workspacePaths`
//      upwards (falling back to cwd when the event carries none).
//   2. If there is NO AI-OFFICE office in scope (global install, unrelated
//      project), there is nothing to verify -> allow the stop. This keeps the
//      hook from ever bricking a non-office workspace.
//   3. Otherwise keep the agent working while the office has pending gates, a
//      card in progress or in rework, or a card in review without approval.
//
// Loop guards: never continue after a user cancel or an error, when the run is
// halted/paused/blocked, or after repeated continuations.

import { readFileSync, existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Highest `executionNum` at which the hook still asks the agent to continue. */
const MAX_EXECUTIONS = 3;
const STOPPED_RUN = new Set(['paused', 'blocked', 'escalated', 'abandoned']);

/**
 * Walk up from `start` looking for a directory that contains .oficina/state.json.
 * No other marker stops the walk (a monorepo package is not the office). It ends
 * before the disk root and the user's home: an office kept there is not the office
 * of every project below it, and must not hold their agents.
 */
function findOfficeRoot(start) {
  const home = comparable(os.homedir());
  for (let dir = path.resolve(start); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (comparable(dir) === home) break;
    if (existsSync(path.join(dir, '.oficina', 'state.json'))) return dir;
  }
  return null;
}

function comparable(dir) {
  // HOME and cwd can name the same folder through a symlink (macOS /var).
  let resolved = path.resolve(dir);
  try {
    resolved = realpathSync.native(resolved);
  } catch {
    // A folder that does not exist keeps its textual form.
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Decide whether the office still has unverified work. Returns null if clear. */
function blockingReason(state) {
  if (!state || typeof state !== 'object') return null;

  // 1) Explicit pending gates from the orchestrator win.
  if (Array.isArray(state.pendingGates) && state.pendingGates.length > 0) {
    return `AI-OFFICE: ${state.pendingGates.length} gate(s) pending verification: ` +
      state.pendingGates.join(', ');
  }

  // 2) Cards that are still being worked or have not been approved by a reviewer.
  const cards = state.cards && typeof state.cards === 'object' ? state.cards : {};
  const unverified = [];
  for (const [id, card] of Object.entries(cards)) {
    if (!card || typeof card !== 'object') continue;
    // The core records an approval as `result: "APROBADO: <note>"`.
    const approved = typeof card.result === 'string' && card.result.startsWith('APROBADO');
    if (card.state === 'in_progress' || card.state === 'rework' || (card.state === 'review' && !approved)) {
      unverified.push(`${id} (${card.state})`);
    }
  }
  if (unverified.length > 0) {
    return `AI-OFFICE: card(s) still unverified: ` +
      unverified.join(', ') + '. Finish the work, record evidence and get an independent review before stopping.';
  }

  return null;
}

/** True when asking the agent to continue would loop or override the user. */
function mustAllowStop(event) {
  if (event.terminationReason === 'USER_CANCELED' || event.error) return true;
  if (typeof event.executionNum === 'number') return event.executionNum >= MAX_EXECUTIONS;
  return event.continuationActive === true;
}

/** Return the first blocking reason found across the mounted workspaces. */
function officeReason(event) {
  const workspaces = Array.isArray(event.workspacePaths)
    ? event.workspacePaths.filter((p) => typeof p === 'string' && p)
    : [];
  for (const start of workspaces.length > 0 ? workspaces : [process.cwd()]) {
    const officeRoot = findOfficeRoot(start);
    if (!officeRoot) continue;
    const state = JSON.parse(readFileSync(path.join(officeRoot, '.oficina', 'state.json'), 'utf-8'));
    if (state?.halt || STOPPED_RUN.has(state?.status)) continue;
    const reason = blockingReason(state);
    if (reason) return reason;
  }
  return null;
}

function readStdin() {
  return new Promise((resolve) => {
    let input = '';
    process.stdin.on('data', (chunk) => { input += chunk; });
    process.stdin.on('end', () => resolve(input));
    process.stdin.resume();
  });
}

function main() {
  void readStdin().then((input) => {
    let decision = {};
    try {
      const event = (input.trim() ? JSON.parse(input) : {}) || {};
      if (!mustAllowStop(event)) {
        const reason = officeReason(event);
        if (reason) decision = { decision: 'continue', reason };
      }
      // No office in scope, or office verified -> {} allows the stop.
    } catch (err) {
      // Fail OPEN on any read/parse error: never trap the user in a broken hook.
      // (A corrupt state file must not brick the agent's ability to stop.)
      decision = {};
      process.stderr.write(`[ai-office verify] allow-stop after error: ${err && err.message}\n`);
    }
    process.stdout.write(JSON.stringify(decision));
    process.exit(0);
  });
}

main();