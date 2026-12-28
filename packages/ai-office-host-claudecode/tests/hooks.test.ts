import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

describe('gate', () => {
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
