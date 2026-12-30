/**
 * T12: the office on a real Claude Code, in a disposable project.
 *
 * It spends the user's quota, so it does nothing without --yes. The plugin is
 * loaded with --plugin-dir: nothing is installed and no settings change.
 *
 *   node scripts/t12-real-host.mjs --yes
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.argv.includes('--yes')) {
  console.log('T12 spends your Claude quota. Re-run with --yes to start it.');
  process.exit(1);
}

const plugin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const project = mkdtempSync(path.join(tmpdir(), 'ai-office-t12-'));
writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 't12', scripts: { test: 'node -e 0' } }));
spawnSync('git', ['init', '-q'], { cwd: project });

const task =
  '/ai-office:run --maxagents 2 Two cards in parallel: src/a.js exports a(), src/b.js exports b(). ' +
  'Each worker asks the other one question over the bus before submitting.';
const run = spawnSync('claude', ['--plugin-dir', `"${plugin}"`, '--permission-mode', 'acceptEdits', '-p', `"${task}"`], {
  cwd: project,
  shell: true,
  encoding: 'utf8',
  timeout: 30 * 60_000,
});

const office = path.join(project, '.oficina');
const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
const state = read(path.join(office, 'state.json'));
const bus = path.join(office, 'bus', 'peer');
const cards = Object.values(state.cards ?? {});
const checks = {
  'two cards, both done': cards.length === 2 && cards.every((c) => c.state === 'done'),
  'reviewer is never the owner': cards.length > 0 && cards.every((c) => c.reviewer && c.reviewer !== c.owner),
  'messages between agents': existsSync(bus) && readdirSync(bus).length > 0,
  'no guard violations': cards.every((c) => !c.violations?.length),
};

console.log(run.stdout, run.stderr);
for (const [name, ok] of Object.entries(checks)) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
console.log(`project: ${project}`);
console.log('By hand: nested subagent is read-only; SubagentStop fires after SubagentHandback; a resumed agent takes its slot.');
process.exit(run.status === 0 && Object.values(checks).every(Boolean) ? 0 : 1);
