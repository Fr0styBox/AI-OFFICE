import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { handle } from '../src/hooks/desk.js';
import { createOffice, readRegistry, sessionKey, updateRegistry } from '../src/office/registry.js';

const project = mkdtempSync(path.join(tmpdir(), 'ai-office-assist-'));
afterAll(() => rmSync(project, { recursive: true, force: true }));

const card = (id: string, owner: string, state: string, acceptance: string[]) =>
  ({ id, title: id, owner, state, acceptance, attempts: 0, scope: { mayTouch: [`${id}/**`], forbidden: [] } }) as never;
const member = (agentId: string, cardId: string) => ({ agentId, cardId, kind: 'work' as const, blocks: 0, notified: [] });
const stop = (agent: string) =>
  handle({ hook_event_name: 'SubagentStop', session_id: 's', agent_id: agent }, project);
const sessions = async () => Object.keys((await createOffice(project).loadState()).sessions);

describe('a finished worker helps the teammate with most left', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    const office = createOffice(project);
    await office.init();
    await updateRegistry(office, (r) => {
      r.members = { done: member('ana', 'A'), slow: member('beto', 'B'), slower: member('caro', 'C') };
    });
    await office.runUnderLock(async (state) => {
      state.maxParallelAgents = 3;
      state.order = ['A', 'B', 'C'];
      state.cards = {
        A: card('A', 'ana', 'review', ['a']),
        B: card('B', 'beto', 'in_progress', ['b1']),
        C: card('C', 'caro', 'in_progress', ['c1', 'c2', 'c3']),
      };
      state.cards.A!.approval = { by: 'x' } as never;
      office.bindSession(state, sessionKey('done'), 'ana', 'A');
      office.bindSession(state, sessionKey('slow'), 'beto', 'B');
      office.bindSession(state, sessionKey('slower'), 'caro', 'C');
      await office.saveState(state);
    });
  });

  it('sends it to the card with most criteria open and tells the owner', async () => {
    const first = await stop('done');
    expect(first.decision).toBe('block');
    expect(String(first.reason)).toContain('Help caro');
    const office = createOffice(project);
    await office.openExisting();
    const inbox = await office.bus.receive('caro', ['peer']);
    expect(inbox.some((m) => m.from === 'ana' && m.kind === 'HELP_ACCEPT')).toBe(true);
    expect(await sessions()).toContain(sessionKey('done'));
  });

  it('moves to the next teammate, then leaves and frees its slot', async () => {
    // It only moves on once it sent the owner something (C13).
    const sent = (to: string) =>
      updateRegistry(createOffice(project), (r) => {
        r.members.done!.sent = [to];
      });
    await sent('caro');
    expect(String((await stop('done')).reason)).toContain('Help beto');
    await sent('beto');
    expect(await stop('done')).toEqual({});
    expect(await sessions()).not.toContain(sessionKey('done'));
    expect((await readRegistry(createOffice(project))).members.done!.assisted).toEqual(['C', 'B']);
  });

  it('does not take the slot back on a late PostToolUse', async () => {
    await handle(
      { hook_event_name: 'PostToolUse', session_id: 's', agent_id: 'done', tool_name: 'SubagentHandback' },
      project,
    );
    expect(await sessions()).not.toContain(sessionKey('done'));
  });

  it('leaves at once when a delivered card is waiting for that slot', async () => {
    const office = createOffice(project);
    await office.runUnderLock(async (state) => {
      state.maxParallelAgents = 2;
      state.cards.B!.state = 'review';
      office.endSession(state, sessionKey('slow'));
      await office.saveState(state);
    });
    await updateRegistry(office, (r) => {
      r.members.fresh = member('dani', 'A');
    });
    expect(await stop('fresh')).toEqual({});
  });
});
