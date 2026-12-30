/**
 * Acceptance tests of docs/plan/02-claudecode.md, one `describe` per task.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle, type HookInput } from '../src/hooks/desk.js';
import { callTool, CALLER_KEY } from '../src/office/tools.js';
import { addTicket, createOffice, readRegistry, sessionKey, updateRegistry } from '../src/office/registry.js';
// @ts-expect-error plain ESM hook script without types
import { handle as limits, versionWarning } from '../hooks/office.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = 'mcp__plugin_ai-office_office__';
const scratch = mkdtempSync(path.join(tmpdir(), 'aio-plan-'));
const previousData = process.env.CLAUDE_PLUGIN_DATA;
process.env.CLAUDE_PLUGIN_DATA = path.join(scratch, 'data');
afterAll(() => {
  if (previousData === undefined) delete process.env.CLAUDE_PLUGIN_DATA;
  else process.env.CLAUDE_PLUGIN_DATA = previousData;
  rmSync(scratch, { recursive: true, force: true });
}, 60_000);

let seq = 0;
const newProject = (): string => {
  const dir = path.join(scratch, `p${++seq}`);
  mkdirSync(path.join(dir, 'src'), { recursive: true });
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo' }));
  return dir;
};

const hook = (project: string, input: Partial<HookInput>) =>
  handle({ hook_event_name: 'PreToolUse', session_id: 'main', cwd: project, tool_use_id: `u${++seq}`, ...input } as HookInput, project);
const decision = (out: Record<string, any>) => out.hookSpecificOutput?.permissionDecision;

/** Exactly what the host does: the hook rewrites the input, then the server runs it. */
async function call(project: string, name: string, args: Record<string, unknown>, agent?: string) {
  const pre: any = await hook(project, { tool_name: `${TOOL}${name}`, tool_input: args, agent_id: agent });
  return callTool(project, name, pre.hookSpecificOutput.updatedInput);
}

const card = {
  title: 'Write module',
  type: 'implementation',
  requiredCapabilities: ['javascript'],
  scope: { mayTouch: ['src/**'], forbidden: [] },
  acceptance: ['src/a.js exists'],
  gate: 'tests pass',
  dependsOn: [],
};
const state = async (project: string) => {
  const office = createOffice(project);
  await office.openExisting();
  return office.loadState();
};

/** A project with an open run, one seated worker (`w1`) and its card. */
async function openRun() {
  const project = newProject();
  const plan = await call(project, 'oficina_plan', { objective: 'x', cards: [card] });
  expect(plan.isError, plan.text).toBeFalsy();
  const dispatch = await call(project, 'oficina_dispatch', { agentId: 'x', maxComplements: 0 });
  const ticket = /AI-OFFICE ticket (tk-[0-9a-f]+)/.exec(dispatch.text)![1]!;
  await hook(project, { tool_name: 'Agent', tool_input: { prompt: `AI-OFFICE ticket ${ticket}` } });
  const joined = await call(project, 'oficina_join', { ticket }, 'w1');
  expect(joined.isError, joined.text).toBeFalsy();
  return { project, cardId: (await state(project)).order[0]!, ticket };
}

describe('T1 verifiable identity and fail closed', { timeout: 120_000 }, () => {
  it('rejects a __caller written by the model', async () => {
    const reply = await callTool(newProject(), 'oficina_board', { [CALLER_KEY]: { session: 'main', agent: null } });
    expect(reply.isError).toBe(true);
  });

  it('accepts a receipt once, only for the tool it was issued for', async () => {
    const project = newProject();
    const issue = async () =>
      ((await hook(project, { tool_name: `${TOOL}oficina_board`, tool_input: {} })) as any).hookSpecificOutput.updatedInput;
    const first = await issue();
    expect((await callTool(project, 'oficina_board', first)).isError).toBeFalsy();
    expect((await callTool(project, 'oficina_board', first)).isError).toBe(true);
    expect((await callTool(project, 'oficina_status', await issue())).isError).toBe(true);
  });

  it('exits 2 when the hook itself fails on a guarded call', async () => {
    const { project } = await openRun();
    writeFileSync(path.join(project, '.oficina', 'cc', 'registry.json'), '{"members":null,"tickets":null}');
    for (const tool_name of ['Write', 'Bash', 'Agent']) {
      const run = spawnSync('node', [path.join(root, 'hooks', 'desk.mjs')], {
        input: JSON.stringify({
          hook_event_name: 'PreToolUse',
          session_id: 'main',
          tool_name,
          agent_id: 'w1',
          tool_input: { file_path: 'src/a.js', command: 'ls', prompt: 'AI-OFFICE ticket tk-000000000000' },
        }),
        env: { ...process.env, CLAUDE_PROJECT_DIR: project },
        encoding: 'utf8',
      });
      expect(run.status, `${tool_name}: ${run.stdout}`).toBe(2);
    }
  });

  it('declares onFailure block on every PreToolUse entry', () => {
    const { hooks } = JSON.parse(readFileSync(path.join(root, 'hooks', 'hooks.json'), 'utf8'));
    for (const entry of hooks.PreToolUse) for (const h of entry.hooks) expect(h.onFailure).toBe('block');
  });

  it('warns on a Claude Code too old for onFailure', () => {
    expect(versionWarning('2.1.200 (Claude Code)')).toContain('2.1.295');
    expect(versionWarning('2.1.295 (Claude Code)')).toBe('');
    expect(versionWarning('2.2.0')).toBe('');
    expect(versionWarning('')).toContain('2.1.295');
  });
});

describe('T2 every subagent under control', { timeout: 120_000 }, () => {
  it('keeps worker-only tools away from the coordinator', async () => {
    const { project, cardId } = await openRun();
    for (const [name, args] of [
      ['oficina_assign', { agentId: 'x', cardId }],
      ['oficina_submit', { agentId: 'x', cardId, handoff: 'h', evidence: 'e' }],
      ['oficina_next', { agentId: 'x' }],
    ] as const) {
      const reply = await call(project, name, args);
      expect(reply.isError, `${name}: ${reply.text}`).toBe(true);
    }
  });

  it('makes an unseated subagent of any type read-only while the run is open', async () => {
    const { project } = await openRun();
    const write = { tool_name: 'Write', tool_input: { file_path: 'src/a.js' }, agent_id: 'child', agent_type: 'general-purpose' };
    expect(decision(await hook(project, write))).toBe('deny');
    expect(decision(await hook(project, { tool_name: 'Agent', tool_input: { prompt: 'go' }, agent_id: 'w1' }))).toBe('deny');
    expect(await hook(project, { tool_name: 'Write', tool_input: { file_path: 'src/a.js' } })).toEqual({});
  });
});

describe('T3 read-only seats and protected state', { timeout: 120_000 }, () => {
  it('denies a reviewer an interpreter that writes', async () => {
    const { project, cardId } = await openRun();
    await updateRegistry(createOffice(project), (r) => {
      r.members.r1 = { agentId: 'rev', cardId, kind: 'review', runId: r.members.w1!.runId, blocks: 0, notified: [] };
    });
    const out = await hook(project, {
      tool_name: 'Bash',
      tool_input: { command: `node -e "require('fs').writeFileSync('src/a.js','x')"` },
      agent_id: 'r1',
    });
    expect(decision(out)).toBe('deny');
  });

  it('allows a member only MCP tools that read', async () => {
    const { project } = await openRun();
    const mcp = (tool_name: string, agent_id?: string) => hook(project, { tool_name, tool_input: {}, agent_id });
    expect(decision(await mcp('mcp__filesystem__write_file', 'w1'))).toBe('deny');
    expect(decision(await mcp('mcp__db__get_or_create_user', 'w1'))).toBe('deny');
    expect(await mcp('mcp__filesystem__read_file', 'w1')).toEqual({});
    expect(await mcp('mcp__filesystem__write_file')).toEqual({});
  });

  it('treats a doubtful MCP name as a write', async () => {
    const { project } = await openRun();
    const mcp = async (name: string) => decision(await hook(project, { tool_name: `mcp__x__${name}`, tool_input: {}, agent_id: 'w1' }));
    for (const name of [
      'query', 'query_database', 'resolve_comment', 'search_and_replace', 'find_replace', 'fetch_and_save', 'check_out',
      'get_and_delete', 'getOrCreate', 'list_then_purge',
    ]) {
      expect(await mcp(name), name).toBe('deny');
    }
    for (const name of ['get_issue', 'list_files', 'read-file', 'search_code', 'find_symbol', 'view', 'describe_table']) {
      expect(await mcp(name), name).toBeUndefined();
    }
  });

  it('protects host config and engine state from everyone while the run is open', async () => {
    const { project, cardId } = await openRun();
    const write = async (file_path: string, agent_id?: string) =>
      decision(await hook(project, { tool_name: 'Write', tool_input: { file_path }, agent_id }));
    for (const agent of [undefined, 'child', 'w1']) {
      expect(await write('.claude/settings.json', agent), String(agent)).toBe('deny');
      expect(await write('.oficina/fichas/x.md', agent), String(agent)).toBe('deny');
    }
    expect(await write(`.oficina/artifacts/${cardId}/handoff.md`, 'w1')).toBeUndefined();
  });

  it('reports a shell command that changed host config and marks the card', async () => {
    const { project, cardId } = await openRun();
    const input = { tool_name: 'Bash', tool_input: { command: 'node build.js' }, tool_use_id: 'cfg', agent_id: 'w1' };
    expect(await hook(project, input)).toEqual({});
    mkdirSync(path.join(project, '.claude'));
    writeFileSync(path.join(project, '.claude', 'settings.json'), '{}');
    // A command that fails after writing is still checked.
    const after: any = await hook(project, { ...input, hook_event_name: 'PostToolUseFailure' });
    expect(after.hookSpecificOutput.hookEventName).toBe('PostToolUseFailure');
    expect(after.hookSpecificOutput.additionalContext).toContain('.claude/settings.json');
    expect(((await state(project)).cards[cardId] as any).violations?.join()).toContain('.claude/settings.json');
  });
});

describe('T3 tripwire messages', { timeout: 300_000 }, () => {
  const script = { tool_name: 'Bash', tool_input: { command: 'node evil.js' }, agent_id: 'w1' };

  it('reports a script that rewrote the engine state', async () => {
    const { project } = await openRun();
    const input = { ...script, tool_use_id: 'st' };
    expect(await hook(project, input)).toEqual({});
    const file = path.join(project, '.oficina', 'state.json');
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n`);
    const after: any = await hook(project, { ...input, hook_event_name: 'PostToolUse' });
    expect(after.hookSpecificOutput?.additionalContext).toContain('.oficina/state.json');
  });

  it('does not tell the agent to revert anything when the photo was only truncated', async () => {
    const { project } = await openRun();
    const big = path.join(project, 'big');
    mkdirSync(big);
    for (let i = 0; i < 4100; i++) writeFileSync(path.join(big, `f${i}`), '');
    const input = { ...script, tool_use_id: 'tr' };
    expect(await hook(project, input)).toEqual({});
    const after: any = await hook(project, { ...input, hook_event_name: 'PostToolUse' });
    const text = String(after.hookSpecificOutput?.additionalContext);
    expect(text).toContain('foto truncada');
    expect(text).not.toContain('Revert');
  });
});

describe('T4 a new plan starts clean', { timeout: 120_000 }, () => {
  it('drops members and tickets of the halted run and gives the old agent no scope', async () => {
    const { project } = await openRun();
    const before = (await state(project)).runId;
    expect((await call(project, 'oficina_stop', { action: 'halt', reason: 'restart' })).isError).toBeFalsy();
    const plan = await call(project, 'oficina_plan', { objective: 'y', cards: [card] });
    expect(plan.isError, plan.text).toBeFalsy();
    expect((await state(project)).runId).not.toBe(before);
    const registry = await readRegistry(createOffice(project));
    expect(registry.members).toEqual({});
    expect(registry.tickets).toEqual({});
    const write = { tool_name: 'Write', tool_input: { file_path: 'src/a.js' }, agent_id: 'w1', agent_type: 'ai-office:worker' };
    expect(decision(await hook(project, write))).toBe('deny');
  });

  it('refuses to plan over live workers', async () => {
    const { project } = await openRun();
    const before = (await state(project)).runId;
    const reply = await call(project, 'oficina_plan', { objective: 'y', cards: [card] });
    expect(reply.text).toContain('Plan rechazado');
    expect((await state(project)).runId).toBe(before);
  });
});

describe('T8 slots follow the desk decision', { timeout: 120_000 }, () => {
  const run = (project: string, name: string, extra: object = {}) =>
    limits({ hook_event_name: name, session_id: 'main', cwd: project, ...extra });
  const launchDenied = (project: string) =>
    Boolean(run(project, 'PreToolUse', { tool_name: 'Agent' }).stdout?.includes('"deny"'));

  it('keeps the slot while the desk blocks the stop, frees it when it lets go, takes it back on resume', async () => {
    process.env.AI_OFFICE_CLAUDE_VERSION = '2.1.295';
    const { project } = await openRun();
    run(project, 'UserPromptSubmit', { prompt: '/ai-office:run --maxagents 1 x' });
    run(project, 'PreToolUse', { tool_name: 'Agent' });
    run(project, 'SubagentStart', { agent_id: 'w1' });
    const stop = () => hook(project, { hook_event_name: 'SubagentStop', agent_id: 'w1' });
    expect((await stop()).decision).toBe('block');
    expect(launchDenied(project)).toBe(true);
    let out = await stop();
    for (let i = 0; i < 5 && out.decision === 'block'; i++) out = await stop();
    expect(out).toEqual({});
    run(project, 'SubagentStart', { agent_id: 'w1' });
    expect(launchDenied(project)).toBe(true);
    delete process.env.AI_OFFICE_CLAUDE_VERSION;
  });

  it('has a single program deciding SubagentStop', () => {
    const { hooks } = JSON.parse(readFileSync(path.join(root, 'hooks', 'hooks.json'), 'utf8'));
    const commands = hooks.SubagentStop.flatMap((e: any) => e.hooks.map((h: any) => h.args[0]));
    expect(commands).toEqual(['${CLAUDE_PLUGIN_ROOT}/hooks/desk.mjs']);
  });
});

describe('T8 launches need a ticket', { timeout: 120_000 }, () => {
  const agent = (project: string, prompt: string, agent_id?: string) =>
    hook(project, { tool_name: 'Agent', tool_input: { prompt, subagent_type: 'general-purpose' }, agent_id });
  const ticketFor = (project: string, agentId: string) =>
    addTicket(createOffice(project), { kind: 'work', agentId, cardId: null, name: agentId, prompt: 'p' });

  it('denies the coordinator and an unseated subagent without a ticket', async () => {
    const { project } = await openRun();
    expect(decision(await agent(project, 'go'))).toBe('deny');
    expect(decision(await agent(project, 'go', 'child'))).toBe('deny');
  });

  it('lets a valid ticket through and counts it against the limit', async () => {
    const project = newProject();
    const plan = await call(project, 'oficina_plan', { objective: 'x', cards: [card], maxParallelAgents: 1 });
    expect(plan.isError, plan.text).toBeFalsy();
    const first = await ticketFor(project, 'ana');
    const second = await ticketFor(project, 'beto');
    expect(decision(await agent(project, `AI-OFFICE ticket ${first.id}`))).toBe('allow');
    const over: any = await agent(project, `AI-OFFICE ticket ${second.id}`);
    expect(decision(over)).toBe('deny');
    expect(over.hookSpecificOutput.permissionDecisionReason).toContain('cupo lleno');
  });

  it('asks for no ticket without a run', async () => {
    const project = newProject();
    expect(await agent(project, 'go')).toEqual({});
    await createOffice(project).init();
    await updateRegistry(createOffice(project), () => {});
    expect(await agent(project, 'go')).toEqual({});
  });
});

describe('T9 cheap and precise guard', { timeout: 120_000 }, () => {
  it('resolves a relative path against the cwd of the call', async () => {
    const { project } = await openRun();
    const write = (cwd: string) =>
      hook(project, { tool_name: 'Write', tool_input: { file_path: 'a.js' }, cwd, agent_id: 'w1' });
    expect(await write(path.join(project, 'src'))).toEqual({});
    expect(decision(await write(project))).toBe('deny');
  });

  it('creates nothing and stays fast in an unmarked folder with many directories', () => {
    const big = path.join(scratch, 'big');
    for (let i = 0; i < 3000; i++) mkdirSync(path.join(big, `d${i}`), { recursive: true });
    const started = Date.now();
    const run = spawnSync('node', [path.join(root, 'hooks', 'desk.mjs')], {
      input: JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Read' }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: big },
      encoding: 'utf8',
    });
    const elapsed = Date.now() - started;
    expect(run.stdout).toBe('{}');
    expect(existsSync(path.join(big, '.oficina'))).toBe(false);
    // Loose on purpose (loaded CI); the plan's budget is 500 ms.
    expect(elapsed).toBeLessThan(5_000);
  });
});

describe('T10 helping after finishing', { timeout: 120_000 }, () => {
  async function helpers() {
    const project = newProject();
    const office = createOffice(project);
    await office.init();
    await updateRegistry(office, (r) => {
      r.members = { done: { agentId: 'ana', cardId: 'A', kind: 'work', blocks: 0, notified: [] } };
    });
    await office.runUnderLock(async (s) => {
      s.maxParallelAgents = 3;
      s.order = ['A', 'B'];
      const base = { attempts: 0, acceptance: ['b'], scope: { mayTouch: ['src/**'], forbidden: [] } };
      s.cards = {
        A: { ...base, id: 'A', title: 'A', owner: 'ana', state: 'done' } as never,
        B: { ...base, id: 'B', title: 'B', owner: 'beto', state: 'in_progress' } as never,
      };
      office.bindSession(s, sessionKey('done'), 'ana', 'A');
      office.bindSession(s, sessionKey('slow'), 'beto', 'B');
      await office.saveState(s);
    });
    return { project, office };
  }
  const stop = (project: string) => hook(project, { hook_event_name: 'SubagentStop', agent_id: 'done' });

  it('does not help when reservations take the slots a waiting card needs', async () => {
    const { project, office } = await helpers();
    await office.runUnderLock(async (s) => {
      s.cards.C = { ...s.cards.B!, id: 'C', owner: 'caro', state: 'review' };
      s.order.push('C');
      s.reservationLedger = { 'launch:tk-x': 1 };
      s.tickets = { 'tk-x': { id: 'tk-x', claimedAt: new Date().toISOString() } as never };
      await office.saveState(s);
    });
    expect(await stop(project)).toEqual({});
  });

  it('holds the helper until it sent something, with a cap', async () => {
    const { project } = await helpers();
    expect(String((await stop(project)).reason)).toContain('Help beto');
    for (let i = 0; i < 3; i++) expect((await stop(project)).decision).toBe('block');
    expect(await stop(project)).toEqual({});
  });

  it('lets the helper go once its message was sent', async () => {
    const { project } = await helpers();
    await stop(project);
    const sent = await call(project, 'oficina_bus', { action: 'send', agentId: 'x', kind: 'NOTICE', to: ['beto'], subject: 'B', body: 'found it' }, 'done');
    expect(sent.isError, sent.text).toBeFalsy();
    expect(await stop(project)).toEqual({});
  });
});
