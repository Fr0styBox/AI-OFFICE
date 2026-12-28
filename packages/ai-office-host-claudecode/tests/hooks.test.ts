import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain ESM hook script without types
import { handle, parseFlags } from '../hooks/office.mjs';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'aio-hooks-'));
  process.env.CLAUDE_PLUGIN_DATA = path.join(dir, 'data');
});
afterEach(() => {
  delete process.env.CLAUDE_PLUGIN_DATA;
  rmSync(dir, { recursive: true, force: true });
});

const event = (name: string, extra: object = {}) => handle({ hook_event_name: name, session_id: 's1', cwd: dir, ...extra });
const start = (flags: string) => event('UserPromptSubmit', { prompt: `/ai-office:run ${flags} do it` });
const spawn = () => event('PreToolUse', { tool_name: 'Agent' });
const denied = (r: { stdout?: string }) => r.stdout?.includes('"deny"') ?? false;

describe('parseFlags', () => {
  it.each(['--maxagents 3', '--maxagents=3', '--maxagents3', '--max-agents 3'])('accepts %s', (flag) => {
    expect(parseFlags(`/ai-office:run ${flag} task`).maxAgents).toBe(3);
  });
  it('ignores flags mentioned inside the task', () => {
    expect(parseFlags('/ai-office:run document --maxagents 9').maxAgents).toBe(2);
  });
  it.each([
    ['--gate "node -e \\"process.exit(0)\\""', 'node -e "process.exit(0)"'],
    ['--gate "C:\\tools\\check.cmd"', 'C:\\tools\\check.cmd'],
    ['--gate \u201cnpm run check\u201d', 'npm run check'],
    ['--gate=\u2018npm run check\u2019', 'npm run check'],
  ])('reads the quoted gate in %s', (flag, gate) => {
    const flags = parseFlags(`/ai-office:run ${flag} task`);
    expect(flags.error).toBeUndefined();
    expect(flags.gate).toBe(gate);
  });
  it.each(['--gate "npm test task', '--gate "npm"test task', '--gate \u201cnpm test" task', '--gate "" task'])(
    'rejects the unreadable gate in %s',
    (flag) => {
      expect(parseFlags(`/ai-office:run ${flag}`).error).toContain('--gate');
    },
  );
  it('reports unknown flags', () => {
    expect(parseFlags('/ai-office:run --maxagent x').error).toContain('--maxagent');
  });
});

describe('agent limits', () => {
  it('ignores another /run command', () => {
    event('UserPromptSubmit', { prompt: '/run the app' });
    expect(spawn()).toEqual({});
  });
  it('does nothing without a run', () => {
    expect(spawn()).toEqual({});
  });
  it('denies the agent above the limit and frees the slot on stop', () => {
    start('--maxagents 1');
    expect(denied(spawn())).toBe(false);
    expect(denied(spawn())).toBe(true);
    event('SubagentStart', { agent_id: 'a' });
    expect(denied(spawn())).toBe(true);
    event('SubagentStop', { agent_id: 'a' });
    expect(denied(spawn())).toBe(false);
  });
  it('enforces the total budget', () => {
    start('--maxagents 5 --maxtotal 1');
    spawn();
    expect(denied(spawn())).toBe(true);
  });
});

describe('denied agent calls', () => {
  const call = (id: string) => event('PreToolUse', { tool_name: 'Agent', tool_use_id: id });

  it('frees the slot and the budget on PermissionDenied', () => {
    start('--maxagents 1 --maxtotal 1');
    call('t1');
    event('PermissionDenied', { tool_name: 'Agent', tool_use_id: 't1' });
    expect(denied(call('t2'))).toBe(false);
  });
  it('does not charge the budget for a call that never started an agent', () => {
    vi.useFakeTimers();
    try {
      start('--maxtotal 1');
      call('t1');
      vi.advanceTimersByTime(61_000);
      expect(denied(call('t2'))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  it('still charges an agent approved after a long wait', () => {
    vi.useFakeTimers();
    try {
      start('--maxtotal 1');
      call('t1');
      vi.advanceTimersByTime(61_000);
      event('SubagentStart', { agent_id: 'a' });
      event('SubagentStop', { agent_id: 'a' });
      expect(denied(call('t2'))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it('registers the PermissionDenied hook', () => {
    const { hooks } = JSON.parse(readFileSync(new URL('../hooks/hooks.json', import.meta.url), 'utf8'));
    expect(hooks.PermissionDenied).toBeDefined();
  });
});

describe('gate', () => {
  it('does not run while a background subagent is in flight', () => {
    start('--gate "node -e process.exit(1)"');
    const background_tasks = [{ id: 'a1', type: 'subagent', status: 'running', description: 'x' }];
    expect(event('Stop', { background_tasks })).toEqual({});
    expect(event('Stop', { background_tasks: [{ id: 's', type: 'shell', status: 'running' }] }).exitCode).toBe(2);
    expect(event('Stop', { background_tasks: [] }).stderr).toContain('2/3');
  });
  it('blocks on failure, then releases as not verified', () => {
    start('--gate "node -e process.exit(1)"');
    expect(event('Stop').exitCode).toBe(2);
    expect(event('Stop').exitCode).toBe(2);
    expect(event('Stop').stdout).toContain('NOT VERIFIED');
    expect(event('Stop')).toEqual({});
  });
  it('passes when the npm test script passes', () => {
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node -e 0' } }));
    start('');
    expect(event('Stop').stdout).toContain('PASS');
  });
});
