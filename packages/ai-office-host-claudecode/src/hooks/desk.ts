/**
 * The office desk inside Claude Code: identity, briefings, card scope, bus
 * delivery and "you are not done yet", all enforced by hooks.
 *
 * In a project without an office every event is a no-op that creates nothing.
 */
import path from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  CHANNELS,
  analyzeShellCommand,
  checkScope,
  claimLaunch,
  isRunOpen,
  matchesScope,
  readJson,
  writeJsonAtomic,
  type Card,
  type Office,
  type OfficeState,
  type ScopePolicy,
} from 'ai-office-core';
import { diffSnapshots, snapshotTree, type TripwireSnapshot } from 'ai-office-core/tripwire';
import {
  COORDINATOR,
  TICKET_PATTERN,
  boardSignature,
  createOffice,
  ensureBound,
  hasRegistry,
  isStale,
  readRegistry,
  sessionKey,
  updateRegistry,
  type Member,
  type Registry,
} from '../office/registry.js';
import { pickAssist, sendToAssist } from '../office/assist.js';
import { CALLER_KEY } from '../office/tools.js';

export interface HookInput {
  hook_event_name: string;
  session_id: string;
  cwd?: string;
  agent_id?: string;
  agent_type?: string;
  tool_name?: string;
  tool_use_id?: string;
  tool_input?: Record<string, unknown>;
  background_tasks?: Array<{ type: string }>;
}

export type HookOutput = Record<string, unknown>;

const OFFICE_TOOL = /^mcp__plugin_ai-office_office__/;
const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SHELL = new Set(['Bash', 'PowerShell']);
const AGENT = new Set(['Agent', 'Task']);
/** Nobody edits engine state by hand, and a worker cannot widen its own permissions. */
const PROTECTED_FOR_ALL = ['.oficina/**'];
const PROTECTED_FOR_MEMBERS = ['.oficina/**', '.claude/**'];
const MAX_MEMBER_BLOCKS = 3;
const MAX_STOP_BLOCKS = 10;
const CLOSED = new Set(['done', 'escalated', 'blocked_escalated']);

const pre = (extra: Record<string, unknown>): HookOutput => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', ...extra },
});
const deny = (reason: string): HookOutput =>
  pre({ permissionDecision: 'deny', permissionDecisionReason: `AI-OFFICE: ${reason}` });

export async function handle(input: HookInput, projectDir: string): Promise<HookOutput> {
  const event = input.hook_event_name;
  const tool = input.tool_name ?? '';

  // Identity is stamped on every office call, office or not: it is what lets the
  // server trust the caller.
  if (event === 'PreToolUse' && OFFICE_TOOL.test(tool)) {
    return pre({
      permissionDecision: 'allow',
      updatedInput: {
        ...input.tool_input,
        [CALLER_KEY]: { session: input.session_id, agent: input.agent_id ?? null },
      },
    });
  }

  const office = createOffice(projectDir);
  if (!(await office.openExisting().catch(() => false)) || !hasRegistry(office)) return {};

  if (event === 'PreToolUse') {
    if (AGENT.has(tool)) return brief(office, input);
    if (FILE_TOOLS.has(tool) || SHELL.has(tool)) return guard(office, input);
    return {};
  }
  if (event === 'PostToolUse') return deliver(office, input);
  if (event === 'SubagentStop') return memberStop(office, input);
  if (event === 'Stop') return coordinatorStop(office, input);
  return {};
}

/** Replaces a ticket line with the full briefing, so the coordinator cannot alter it. */
async function brief(office: Office, input: HookInput): Promise<HookOutput> {
  const id = TICKET_PATTERN.exec(String(input.tool_input?.prompt ?? ''))?.[1];
  if (!id) {
    const state = await office.loadState();
    if (!isRunOpen(state) || state.halt) return {};
    return deny('the office run is open: launch agents only with a ticket (oficina_dispatch or oficina_call), or end the run with oficina_stop.');
  }
  const ticket = (await readRegistry(office)).tickets[id];
  if (!ticket) return deny(`ticket ${id} is unknown or already used. Get a new one with oficina_call.`);
  // Reserves the slot and refuses a ticket that is used, stale or over the limit.
  const claim = await claimLaunch(office, `AI-OFFICE ticket ${id}`);
  if (!claim.ok) return deny(claim.reason);
  const prompt = [
    `# AI-OFFICE ticket ${ticket.id}`,
    '',
    `FIRST: call mcp__plugin_ai-office_office__oficina_join with ticket="${ticket.id}" (use ToolSearch if it is not loaded). Until you join you cannot write anything.`,
    'The oficina_* tools named below are the mcp__plugin_ai-office_office__oficina_* tools.',
    `Your office agentId is \`${ticket.agentId}\`. Ask peers for help with oficina_bus / oficina_mesa instead of leaving your scope.`,
    '',
    ticket.prompt,
  ].join('\n');
  return pre({
    permissionDecision: 'allow',
    updatedInput: {
      ...input.tool_input,
      prompt,
      subagent_type: ticket.kind === 'work' ? 'ai-office:worker' : 'ai-office:reviewer',
    },
  });
}

interface Seat {
  member: Member;
  card: Card | undefined;
  state: OfficeState;
}

async function seatOf(office: Office, ccAgentId: string, bind = true): Promise<Seat | undefined> {
  const member = (await readRegistry(office)).members[ccAgentId];
  if (!member) return undefined;
  // Only an agent that is about to act takes a seat again. A late PostToolUse of a
  // finished agent must not, or its slot stays taken for good.
  const state = bind ? await ensureBound(office, ccAgentId, member) : await office.loadState();
  const cardId = state.sessions[sessionKey(ccAgentId)]?.cardId ?? member.cardId;
  // An agent of an earlier run keeps no card: card ids repeat between runs.
  const released = state.sessions[sessionKey(ccAgentId)]?.released;
  const card = cardId && !released && !isStale(member, state) ? state.cards[cardId] : undefined;
  return { member, card, state };
}

function targetsOf(input: HookInput): string[] {
  const args = input.tool_input ?? {};
  if (FILE_TOOLS.has(input.tool_name!)) {
    return [args.file_path, args.notebook_path].filter((p): p is string => typeof p === 'string');
  }
  return analyzeShellCommand(String(args.command ?? ''))
    .filter((c) => !c.uncertain && c.target)
    .map((c) => c.target);
}

async function relativeTo(root: string, target: string): Promise<string> {
  return path.relative(root, path.resolve(root, target)).replace(/\\/g, '/');
}

async function guard(office: Office, input: HookInput): Promise<HookOutput> {
  const root = office.paths.projectRoot;
  const targets = targetsOf(input);
  const relative = await Promise.all(targets.map((t) => relativeTo(root, t)));

  const seat = input.agent_id ? await seatOf(office, input.agent_id) : undefined;
  if (!seat) {
    // A worker that has not joined has no scope yet, so it has no write access.
    if (input.agent_type === 'ai-office:worker') return deny('join the office first (oficina_join).');
    const hit = relative.find((r) => matchesScope(r, PROTECTED_FOR_ALL));
    return hit ? deny(`${hit} belongs to the office engine. Use the oficina_* tools.`) : {};
  }

  const hit = relative.find((r) => matchesScope(r, PROTECTED_FOR_MEMBERS));
  if (hit) return deny(`${hit} is protected.`);

  if (seat.member.kind !== 'work') {
    return targets.length > 0 ? deny(`a ${seat.member.kind} seat is read-only; report what you found instead.`) : {};
  }
  if (!seat.card) {
    return targets.length > 0 ? deny('you have no card. Claim one with oficina_assign first.') : {};
  }

  const policy: ScopePolicy = seat.card.scope;
  for (const target of targets) {
    const verdict = await checkScope(root, target, policy);
    if (!verdict.allowed) {
      return deny(
        `${verdict.reason} Card ${seat.card.id} allows: ${policy.mayTouch.join(', ')}. Ask the owner of that area with oficina_bus help.`,
      );
    }
  }
  if (SHELL.has(input.tool_name!)) await arm(office, input, policy.mayTouch);
  return {};
}

/* Shell commands can write through an interpreter, which no static check sees.
 * Photograph the tree before and compare after. */

const snapshotFile = (office: Office, input: HookInput): string =>
  path.join(office.paths.officeDir, 'cc', `snap-${String(input.tool_use_id).replace(/[^\w-]/g, '_')}.json`);

async function arm(office: Office, input: HookInput, scope: string[]): Promise<void> {
  if (!input.tool_use_id) return;
  const snapshot = await snapshotTree(office.paths.projectRoot, scope);
  await writeJsonAtomic(snapshotFile(office, input), { ...snapshot, files: [...snapshot.files] });
}

async function tripped(office: Office, input: HookInput, seat: Seat): Promise<string | undefined> {
  if (!input.tool_use_id || !seat.card || !SHELL.has(input.tool_name ?? '')) return undefined;
  const file = snapshotFile(office, input);
  const saved = await readJson<Omit<TripwireSnapshot, 'files'> & { files: [string, string][] }>(file);
  if (!saved.ok) return undefined;
  await rm(file, { force: true });
  const before: TripwireSnapshot = { ...saved.value, files: new Map(saved.value.files) };
  const scope = seat.card.scope.mayTouch;
  const after = await snapshotTree(office.paths.projectRoot, scope);
  // Parallel agents write inside their own cards; that is not this agent leaking.
  const others = Object.values(seat.state.cards)
    .filter((c) => c.id !== seat.card!.id && !CLOSED.has(c.state))
    .flatMap((c) => c.scope.mayTouch);
  const leaked = diffSnapshots(before, after, scope).changes.filter(
    (c) => c.outsideScope && !c.path.startsWith('.oficina/') && !matchesScope(c.path, others),
  );
  if (leaked.length === 0) return undefined;
  const list = leaked.map((c) => `${c.kind} ${c.path}`).join(', ');
  await office.bus.send(CHANNELS.peer, {
    from: seat.member.agentId,
    to: [COORDINATOR],
    kind: 'NOTICE',
    subject: seat.card.id,
    body: { outOfScope: list },
  });
  return `AI-OFFICE tripwire: that command changed files outside card ${seat.card.id}: ${list}. Revert them; the coordinator was told.`;
}

const context = (text: string): HookOutput => ({
  hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text },
});

async function unread(office: Office, agentId: string) {
  return office.bus.receive(agentId, [CHANNELS.peer, CHANNELS.command, CHANNELS.arch]);
}

/** Pushes new bus messages into whoever they are addressed to. */
async function deliver(office: Office, input: HookInput): Promise<HookOutput> {
  if (OFFICE_TOOL.test(input.tool_name ?? '')) return {};
  const registry = await readRegistry(office);
  const seat = input.agent_id ? await seatOf(office, input.agent_id, false) : undefined;
  if (input.agent_id && !seat) return {};
  if (!input.agent_id && registry.coordinator !== input.session_id) return {};

  const lines: string[] = [];
  if (seat) {
    const warning = await tripped(office, input, seat);
    if (warning) lines.push(warning);
  }

  const agentId = seat?.member.agentId ?? COORDINATOR;
  const seen = new Set(seat ? seat.member.notified : registry.coordinatorNotified);
  const fresh = (await unread(office, agentId)).filter((m) => !seen.has(m.id) && m.from !== agentId);
  if (fresh.length > 0) {
    await updateRegistry(office, (r) => {
      const ids = fresh.map((m) => m.id);
      if (input.agent_id) r.members[input.agent_id]?.notified.push(...ids);
      else r.coordinatorNotified.push(...ids);
    });
    lines.push(
      `AI-OFFICE bus: ${fresh.length} new message(s) for ${agentId}: ` +
        fresh.map((m) => `[${m.kind}] from ${m.from} about ${m.subject || '-'} (id ${m.id})`).join('; ') +
        '. Read them with oficina_bus action=receive.',
    );
  }
  return lines.length > 0 ? context(lines.join('\n')) : {};
}

/** What still keeps this member at the desk. */
async function owed(office: Office, seat: Seat): Promise<string[]> {
  const { member, card } = seat;
  const reasons: string[] = [];
  if (card && member.kind === 'work' && card.owner === member.agentId && ['todo', 'in_progress', 'rework'].includes(card.state)) {
    reasons.push(
      `card ${card.id} is ${card.state}: add evidence for each criterion (oficina_evidence) and hand it in (oficina_submit), or ask for help / escalate`,
    );
  }
  if (card && member.kind === 'review' && card.state === 'review' && !card.approval) {
    reasons.push(`card ${card.id} still has no verdict: record it with oficina_review`);
  }
  const asked = (await unread(office, member.agentId)).filter(
    (m) => (m.kind === 'HELP_REQUEST' || m.kind === 'QUESTION') && m.to.includes(member.agentId),
  );
  if (asked.length > 0) {
    reasons.push(`${asked.length} request(s) from peers are unanswered: oficina_bus receive, then oficina_mesa respond`);
  }
  return reasons;
}

async function memberStop(office: Office, input: HookInput): Promise<HookOutput> {
  if (!input.agent_id) return {};
  const seat = await seatOf(office, input.agent_id);
  if (!seat) return {};
  const reasons = await owed(office, seat);
  if (reasons.length > 0 && seat.member.blocks < MAX_MEMBER_BLOCKS) {
    await updateRegistry(office, (r) => {
      const member = r.members[input.agent_id!];
      if (member) member.blocks += 1;
    });
    return { decision: 'block', reason: `AI-OFFICE: you are not done. ${reasons.join('. ')}.` };
  }
  if (reasons.length === 0) {
    const target = await pickAssist(office, seat.state, await readRegistry(office), seat.member);
    if (target) {
      await updateRegistry(office, (r) => {
        const member = r.members[input.agent_id!];
        if (member) (member.assisted ??= []).push(target.card.id);
      });
      return { decision: 'block', reason: await sendToAssist(office, seat.member, target) };
    }
  }
  // Free the slot. The identity stays, so SendMessage can resume this agent.
  await office.runUnderLock(async (state) => {
    office.endSession(state, sessionKey(input.agent_id!));
    await office.saveState(state);
  });
  if (seat.card) await office.leases.release(seat.card.id, seat.member.agentId);
  return {};
}

export function openCards(state: OfficeState): Card[] {
  return state.order.map((id) => state.cards[id]!).filter((c) => c && !CLOSED.has(c.state));
}

async function coordinatorStop(office: Office, input: HookInput): Promise<HookOutput> {
  if (input.background_tasks?.some((t) => t.type === 'subagent')) return {};
  const registry: Registry = await readRegistry(office);
  if (registry.coordinator !== input.session_id) return {};
  const state = await office.loadState();
  const open = openCards(state);
  if (state.halt || open.length === 0) return {};
  const board = boardSignature(state);
  const blocks = registry.stop.board === board ? registry.stop.blocks : 0;
  if (blocks >= MAX_STOP_BLOCKS) return {};
  await updateRegistry(office, (r) => {
    r.stop = { board, blocks: blocks + 1 };
  });
  const next: Record<string, string> = {
    todo: 'launch its agent (oficina_dispatch, or oficina_call purpose="rework")',
    in_progress: 'check on its agent (oficina_mesa), resume it with oficina_call purpose="rework"',
    rework: 'oficina_call purpose="rework"',
    review: 'oficina_call purpose="review"',
    gate: 'oficina_gate',
    blocked: 'unblock it or oficina_escalate',
  };
  return {
    decision: 'block',
    reason: [
      `AI-OFFICE: the run "${state.objective}" has ${open.length} open card(s).`,
      ...open.map(
        (c) =>
          `- ${c.id} [${c.state}] ${c.title} (owner ${c.owner ?? '-'}, reviewer ${c.reviewer ?? '-'}): ${
            c.approval && c.state !== 'rework' ? 'oficina_gate' : (next[c.state] ?? 'see oficina_board')
          }`,
      ),
      'Continue, or use oficina_stop to halt the run if the user wants to stop.',
    ].join('\n'),
  };
}

const runDirectly = (() => {
  try {
    return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (runDirectly) {
  let input: HookInput | undefined;
  try {
    input = JSON.parse(readFileSync(0, 'utf8')) as HookInput;
    const output = await handle(input, process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
    process.stdout.write(JSON.stringify(output));
  } catch (error) {
    process.stderr.write(`AI-OFFICE desk hook failed: ${(error as Error).message}`);
    // Fail closed only where a failure would let a subagent write unchecked.
    const tool = input?.tool_name ?? '';
    process.exit(input?.hook_event_name === 'PreToolUse' && input.agent_id && (FILE_TOOLS.has(tool) || SHELL.has(tool)) ? 2 : 1);
  }
}
