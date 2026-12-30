/**
 * The whole office lifecycle through the two programs Claude Code really runs:
 * the bundled MCP server over stdio and the bundled desk hook, one process per
 * event, exactly as the host does it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const project = mkdtempSync(path.join(tmpdir(), 'ai-office-desk-'));
const data = mkdtempSync(path.join(tmpdir(), 'ai-office-data-'));
const env = { ...process.env, CLAUDE_PROJECT_DIR: project, CLAUDE_PLUGIN_DATA: data };
const TOOL = 'mcp__plugin_ai-office_office__';

let server: ChildProcessWithoutNullStreams;
let nextId = 0;
const waiting = new Map<number, (value: any) => void>();

function rpc(method: string, params: unknown): Promise<any> {
  const id = ++nextId;
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  return new Promise((resolve) => waiting.set(id, resolve));
}

function hook(input: Record<string, unknown>): any {
  const run = spawnSync('node', [path.join(root, 'hooks', 'desk.mjs')], {
    input: JSON.stringify({ session_id: 'main-session', cwd: project, ...input }),
    env,
    encoding: 'utf8',
  });
  const seen = `${String(input.hook_event_name)} status=${run.status} signal=${run.signal} stdout=${run.stdout?.length} stderr=${run.stderr}`;
  expect(run.status, seen).toBe(0);
  expect(run.stdout, seen).not.toBe('');
  return JSON.parse(run.stdout);
}

const before = (tool: string, toolInput: Record<string, unknown>, agent?: string, type?: string) =>
  hook({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: toolInput, tool_use_id: `u${++nextId}`, agent_id: agent, agent_type: type });

/** What Claude Code does: the hook rewrites the input, then the server runs it. */
async function call(name: string, args: Record<string, unknown>, agent?: string) {
  const pre = before(`${TOOL}${name}`, args, agent);
  const reply = await rpc('tools/call', { name, arguments: pre.hookSpecificOutput.updatedInput });
  return { text: reply.result.content[0].text as string, isError: Boolean(reply.result.isError) };
}

const decision = (out: any) => out.hookSpecificOutput?.permissionDecision;
const state = () => JSON.parse(readFileSync(path.join(project, '.oficina', 'state.json'), 'utf8'));
const registry = () => JSON.parse(readFileSync(path.join(project, '.oficina', 'cc', 'registry.json'), 'utf8'));

beforeAll(async () => {
  mkdirSync(path.join(project, 'src'));
  writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'demo', scripts: { test: 'node -e "console.log(\'1 passed\')"' } }));
  server = spawn('node', [path.join(root, 'mcp', 'server.mjs')], { cwd: project, env });
  createInterface({ input: server.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
  });
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
});

afterAll(async () => {
  const exited = new Promise((resolve) => server.once('exit', resolve));
  server.kill();
  await exited;
  rmSync(project, { recursive: true, force: true });
  rmSync(data, { recursive: true, force: true });
});

// Every step starts at least one Node process; under a parallel monorepo run that is slow.
describe('office desk in Claude Code', { timeout: 120_000 }, () => {
  let ticket = '';
  let cardId = '';

  it('does nothing and creates nothing in a project without an office', () => {
    expect(before('Write', { file_path: path.join(project, 'src', 'a.js') })).toEqual({});
    expect(existsSync(path.join(project, '.oficina'))).toBe(false);
  });

  it('exposes the core tools plus join and call', async () => {
    const names = (await rpc('tools/list', {})).result.tools.map((t: { name: string }) => t.name);
    for (const name of ['oficina_plan', 'oficina_dispatch', 'oficina_bus', 'oficina_mesa', 'oficina_join', 'oficina_call']) {
      expect(names).toContain(name);
    }
  });

  it('refuses a call that did not go through the hook', async () => {
    const reply = await rpc('tools/call', { name: 'oficina_board', arguments: {} });
    expect(reply.result.isError).toBe(true);
  });

  it('plans and dispatches, leaving one ticket to launch', async () => {
    const plan = await call('oficina_plan', {
      objective: 'add a greeting',
      cards: [{ title: 'Write greeting module', type: 'implementation', requiredCapabilities: ['javascript'], scope: { mayTouch: ['src/**'], forbidden: [] }, acceptance: ['src/hello.js exports hello'], gate: 'tests pass', dependsOn: [] }],
    });
    expect(plan.isError, plan.text).toBe(false);
    const dispatch = await call('oficina_dispatch', { agentId: 'whatever', maxComplements: 0 });
    expect(dispatch.isError, dispatch.text).toBe(false);
    ticket = /AI-OFFICE ticket (tk-[0-9a-f]+)/.exec(dispatch.text)![1]!;
    cardId = state().order[0];
    expect(existsSync(path.join(project, '.opencode'))).toBe(false);
  });

  it('fills the briefing into the Agent call', () => {
    const out = before('Agent', { prompt: `AI-OFFICE ticket ${ticket}`, subagent_type: 'general-purpose' });
    expect(out.hookSpecificOutput.updatedInput.subagent_type).toBe('ai-office:worker');
    expect(out.hookSpecificOutput.updatedInput.prompt).toContain('oficina_join');
    expect(decision(before('Agent', { prompt: 'AI-OFFICE ticket tk-000000000000' }))).toBe('deny');
  });

  it('refuses an agent launch without a ticket while the run is open', () => {
    expect(decision(before('Agent', { prompt: 'just do it', subagent_type: 'general-purpose' }))).toBe('deny');
  });

  it('gives an unjoined worker no write access and no tools', async () => {
    expect(decision(before('Write', { file_path: 'src/hello.js' }, 'w1', 'ai-office:worker'))).toBe('deny');
    expect((await call('oficina_bus', { action: 'receive', agentId: 'build' }, 'w1')).isError).toBe(true);
  });

  it('seats the worker once and confines it to its card', async () => {
    expect((await call('oficina_join', { ticket }, 'w1')).isError).toBe(false);
    expect((await call('oficina_join', { ticket }, 'w2')).isError).toBe(true);
    expect(before('Write', { file_path: path.join(project, 'src', 'hello.js') }, 'w1')).toEqual({});
    for (const file_path of ['package.json', '.oficina/state.json', '.claude/settings.json', '../outside.js']) {
      expect(decision(before('Write', { file_path }, 'w1')), file_path).toBe('deny');
    }
    expect(decision(before('Bash', { command: 'echo x > package.json' }, 'w1'))).toBe('deny');
    expect(decision(before('PowerShell', { command: 'Set-Content -Path package.json -Value x' }, 'w1'))).toBe('deny');
  });

  it('catches an interpreter write that no static check sees', () => {
    const input = { tool_name: 'Bash', tool_input: { command: 'node build.js' }, tool_use_id: 'trip', agent_id: 'w1' };
    hook({ hook_event_name: 'PreToolUse', ...input });
    writeFileSync(path.join(project, 'sneaky.txt'), 'x');
    const after = hook({ hook_event_name: 'PostToolUse', ...input });
    expect(after.hookSpecificOutput.additionalContext).toContain('sneaky.txt');
    rmSync(path.join(project, 'sneaky.txt'));
  });

  it('pushes bus messages to their recipient and keeps them at the desk until answered', async () => {
    const owner = state().cards[cardId].owner;
    const sent = await call('oficina_bus', { action: 'send', agentId: 'x', kind: 'QUESTION', to: [owner], subject: cardId, body: 'ready?' });
    expect(sent.isError, sent.text).toBe(false);
    const push = hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: {}, agent_id: 'w1' });
    expect(push.hookSpecificOutput.additionalContext).toContain('QUESTION');
    expect(hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: {}, agent_id: 'w1' })).toEqual({});
    const stop = hook({ hook_event_name: 'SubagentStop', agent_id: 'w1', agent_type: 'ai-office:worker' });
    expect(stop.decision).toBe('block');
    const id = /\(id: ([\w-]+)\)/.exec((await call('oficina_bus', { action: 'receive', agentId: 'x' }, 'w1')).text)![1]!;
    await call('oficina_bus', { action: 'ack', agentId: 'x', messageId: id }, 'w1');
  });

  it('does not let the coordinator stop with open cards', () => {
    expect(hook({ hook_event_name: 'Stop' }).decision).toBe('block');
    expect(hook({ hook_event_name: 'Stop', session_id: 'another-session' })).toEqual({});
  });

  it('takes the submission only with the worker identity', async () => {
    writeFileSync(path.join(project, 'src', 'hello.js'), 'export const hello = () => "hi";\n');
    const evidence = await call('oficina_evidence', { action: 'add', cardId, agentId: 'x', requirementIndex: 0, kind: 'inspection', ref: 'src/hello.js' }, 'w1');
    expect(evidence.isError, evidence.text).toBe(false);
    const submit = await call('oficina_submit', { agentId: 'someone-else', cardId, handoff: 'wrote src/hello.js', evidence: '1 passed' }, 'w1');
    expect(submit.isError, submit.text).toBe(false);
    expect(state().cards[cardId].state).toBe('review');
    expect(hook({ hook_event_name: 'SubagentStop', agent_id: 'w1', agent_type: 'ai-office:worker' })).toEqual({});
  });

  it('accepts a verdict only from an independent reviewer', async () => {
    const own = await call('oficina_review', { agentId: 'build', cardId, verdict: 'approved', reason: 'ok', review: 'ok' });
    expect(own.isError).toBe(true);
    const reviewer = state().cards[cardId].reviewer;
    expect(reviewer).toBeTruthy();
    expect(reviewer).not.toBe('build');
    expect(reviewer).not.toBe(state().cards[cardId].owner);
    const called = await call('oficina_call', { agentId: reviewer, cardId, purpose: 'review' });
    expect(called.isError, called.text).toBe(false);
    const reviewTicket = /AI-OFFICE ticket (tk-[0-9a-f]+)/.exec(called.text)![1]!;
    expect((await call('oficina_join', { ticket: reviewTicket }, 'r1')).isError).toBe(false);
    expect(decision(before('Edit', { file_path: 'src/hello.js' }, 'r1'))).toBe('deny');
    const verdict = await call('oficina_review', { agentId: 'x', cardId, verdict: 'approved', reason: 'criterion shown', review: 'read src/hello.js' }, 'r1');
    expect(verdict.isError, verdict.text).toBe(false);
    // The card stays in `review` until the gate, but the reviewer is finished.
    expect(hook({ hook_event_name: 'SubagentStop', agent_id: 'r1', agent_type: 'ai-office:reviewer' })).toEqual({});
  });

  it('gives an agent left over from another run no write access', () => {
    const file = path.join(project, '.oficina', 'cc', 'registry.json');
    const saved = readFileSync(file, 'utf8');
    const data = JSON.parse(saved);
    data.members.w1.runId = 'previous-run';
    writeFileSync(file, JSON.stringify(data));
    expect(decision(before('Write', { file_path: 'src/hello.js' }, 'w1'))).toBe('deny');
    writeFileSync(file, saved);
  });

  it('gives a released agent no write access', () => {
    const file = path.join(project, '.oficina', 'state.json');
    const saved = readFileSync(file, 'utf8');
    const data = JSON.parse(saved);
    data.sessions['cc:w1'] = { ...data.sessions['cc:w1'], kind: 'work', agentId: data.cards[cardId].owner, cardId: null, released: true };
    writeFileSync(file, JSON.stringify(data));
    expect(decision(before('Write', { file_path: 'src/hello.js' }, 'w1'))).toBe('deny');
    writeFileSync(file, saved);
  });

  it('closes the card through the gate and then lets the run end', async () => {
    const gate = await call('oficina_gate', { cardId });
    expect(state().cards[cardId].state, gate.text).toBe('done');
    expect(hook({ hook_event_name: 'Stop' })).toEqual({});
    expect(registry().coordinator).toBe('main-session');
  });
});
