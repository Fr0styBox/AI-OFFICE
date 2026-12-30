/**
 * The office tools as Claude Code sees them: the core tools plus `oficina_join`
 * and `oficina_call`, with identity and permissions decided by the caller the
 * hook reports, never by what the model typed.
 */
import { z } from 'zod';
import { buildTools, ensureIndependentReviewer, installedSkills, isRunOpen, renderSkillsSection, type OficinaTool, type Office } from 'ai-office-core';
import {
  COORDINATOR,
  addTicket,
  createOffice,
  ensureBound,
  isStale,
  join,
  readRegistry,
  sessionKey,
  updateRegistry,
  type Member,
  type TicketKind,
} from './registry.js';

/** Injected by the PreToolUse hook; whatever the model sent is overwritten. */
export interface Caller {
  session: string;
  agent: string | null;
}

export const CALLER_KEY = '__caller';

/** Tools only the main session may use. */
const COORDINATOR_ONLY = new Set([
  'oficina_plan',
  'oficina_dispatch',
  'oficina_call',
  'oficina_gate',
  'oficina_stop',
  'oficina_bus_cleanup',
]);
/** Tools that write a card's deliverable; read-only members cannot use them. */
const WORK_ONLY = new Set(['oficina_assign', 'oficina_submit', 'oficina_next']);
/** What a subagent can see before joining. */
const OPEN = new Set(['oficina_board', 'oficina_status']);

export interface ToolResult {
  text: string;
  isError?: boolean;
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const joinArgs = z.object({
  ticket: z.string().describe('The ticket id from your prompt, e.g. tk-0123456789ab.'),
});

const callArgs = z.object({
  agentId: z
    .string()
    .optional()
    .describe('Office agent to bring to the desk (see oficina_board). Omit it for a review: the assigned reviewer is used.'),
  cardId: z.string().describe('Card the call is about.'),
  purpose: z
    .enum(['review', 'help', 'rework'])
    .describe('review = independent verdict · help = answer a help request · rework = fix a rejected card'),
  note: z.string().optional().describe('Extra context for the agent.'),
});

function hostTools(office: Office): Record<string, { description: string; args: z.ZodType }> {
  return {
    // A subagent session is `cc:<agent_id>`; anything else is the main session.
    ...(buildTools(office, { isChildSession: (session) => session.startsWith('cc:') }) as Record<
      string,
      OficinaTool & { args: z.ZodType }
    >),
    oficina_join: {
      description:
        'Subagents only: take your seat at the office with the ticket in your prompt. Call it before any other tool.',
      args: joinArgs,
    },
    oficina_call: {
      description:
        'Coordinator only: bring an office agent to the desk to review a submitted card, answer a help request or redo a rejected card. Returns the exact Agent or SendMessage call to make.',
      args: callArgs,
    },
  };
}

export function listTools(projectDir: string): ToolSpec[] {
  return Object.entries(hostTools(createOffice(projectDir))).map(([name, def]) => {
    const schema = z.toJSONSchema(def.args, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
    delete schema.$schema;
    delete schema.additionalProperties;
    return { name, description: def.description, inputSchema: schema };
  });
}

const fail = (text: string): ToolResult => ({ text, isError: true });

/** The exact call the coordinator has to make to seat a ticket. */
function launchLine(ticket: { id: string; kind: TicketKind; agentId: string; cardId: string | null }): string {
  const type = ticket.kind === 'work' ? 'ai-office:worker' : 'ai-office:reviewer';
  return `- Agent(subagent_type="${type}", run_in_background=true, description="${ticket.kind} ${ticket.cardId ?? ''} ${ticket.agentId}", prompt="AI-OFFICE ticket ${ticket.id}")`;
}

async function launchList(office: Office): Promise<string> {
  const live = (await office.loadState()).tickets ?? {};
  const tickets = Object.values((await readRegistry(office)).tickets).filter((t) => live[t.id]);
  if (tickets.length === 0) return '';
  return [
    '',
    '## Launch these agents now',
    'Claude Code starts them; the office fills in each briefing. Launch at most as many at once as the run allows.',
    ...tickets.map(launchLine),
  ].join('\n');
}

async function call(office: Office, args: z.infer<typeof callArgs>): Promise<ToolResult> {
  const state = await office.loadState();
  const card = state.cards[args.cardId];
  if (!card) return fail(`Unknown card: ${args.cardId}`);
  if (args.purpose === 'review' && card.state !== 'review') {
    return fail(`${args.cardId} is ${card.state}; only a submitted card is reviewed.`);
  }
  const agentId = args.purpose === 'review' ? await ensureIndependentReviewer(office, args.cardId) : args.agentId;
  if (!agentId) return fail(`purpose="${args.purpose}" needs an agentId.`);
  const roster = await office.loadRoster(state.runId);
  const entry = roster.agents[agentId];
  if (!entry || agentId === COORDINATOR) {
    return fail(`Unknown agent: ${agentId}. Roster: ${Object.keys(roster.agents).join(', ')}`);
  }
  if (args.purpose === 'rework' && card.owner !== agentId) {
    return fail(`${args.cardId} belongs to ${card.owner ?? 'nobody'}.`);
  }

  const kind: TicketKind = args.purpose === 'rework' ? 'work' : args.purpose;
  const registry = await readRegistry(office);
  const live = Object.entries(registry.members).find(
    ([, m]) => m.agentId === agentId && m.cardId === args.cardId && m.kind === kind && !isStale(m, state),
  );
  if (live) {
    await updateRegistry(office, (r) => {
      const member = r.members[live[0]];
      if (member) member.blocks = 0;
    });
    return {
      text: `${agentId} already has a session. Resume it: SendMessage(to="${live[0]}", message="Office ${args.purpose} of ${args.cardId}. ${args.note ?? 'Check oficina_bus receive and oficina_board.'}")`,
    };
  }

  const ticket = await addTicket(office, {
    kind,
    agentId: agentId,
    cardId: args.cardId,
    name: entry.displayName,
    prompt: [
      `You are ${entry.displayName}, office agent \`${agentId}\`. Your full role definition is in ${entry.fichaPath}; read it first.`,
      '',
      `## Card ${card.id}: ${card.title}`,
      'Acceptance criteria:',
      ...card.acceptance.map((a) => `- ${a}`),
      `Gate: ${card.gate}`,
      `Scope: ${card.scope.mayTouch.join(', ')}`,
      '',
      renderSkillsSection(card, { capabilities: [] }, installedSkills(office.paths.projectRoot)),
      '',
      args.purpose === 'review'
        ? `Review it independently. Read the changed files and .oficina/artifacts/${card.id}/, verify every criterion, then record the verdict with oficina_review. You cannot edit files.`
        : args.purpose === 'help'
          ? 'Read your messages with oficina_bus receive and answer the help request with oficina_mesa respond. You cannot edit files.'
          : 'The card was sent back. Read the review and the gate output in its artifacts folder, fix exactly that, add evidence and submit again.',
      ...(args.note ? ['', args.note] : []),
    ].join('\n'),
  });
  return { text: `Ticket ready. Launch it now:\n${launchLine(ticket)}` };
}

/**
 * Seats a main session as coordinator. It keeps the seat of another one only
 * when that run is over, and records the relief.
 */
function seatCoordinator(office: Office, session: string): Promise<boolean> {
  return office.runUnderLock(async (state) => {
    const current = state.coordinator?.sessionId;
    if (current === session) return true;
    if (current && isRunOpen(state)) return false;
    state.coordinator = { sessionId: session, resumes: 0, notified: [] };
    if (current) {
      state.decisions.push({
        at: new Date(office.now()).toISOString(),
        cardId: '—',
        decision: 'takeover',
        reason: `coordinación tomada por ${session} (antes: ${current}, corrida terminada)`,
        actor: 'usuario',
      });
    }
    await office.saveState(state);
    return true;
  });
}

export async function callTool(projectDir: string, name: string, raw: unknown): Promise<ToolResult> {
  const input = { ...((raw ?? {}) as Record<string, unknown>) };
  const caller = input[CALLER_KEY] as Caller | undefined;
  delete input[CALLER_KEY];
  // Fail closed: without the hook there is no identity to trust.
  if (!caller?.session) {
    return fail('AI-OFFICE hooks are not running, so the caller cannot be identified. Enable the plugin hooks (/hooks) and retry.');
  }

  const office = createOffice(projectDir);
  await office.init();
  const def = hostTools(office)[name];
  if (!def) return fail(`Unknown tool: ${name}`);

  let member: Member | undefined;
  if (caller.agent) {
    if (name === 'oficina_join') {
      const { ticket } = joinArgs.parse(input);
      try {
        const joined = await join(office, caller.agent, ticket);
        // Seating a worker claims its card, so the board never shows work nobody started.
        let claim = '';
        if (joined.kind === 'work' && joined.cardId) {
          const state = await office.loadState();
          const card = state.cards[joined.cardId];
          if (card && (card.state === 'todo' || card.state === 'rework')) {
            const claimed = await office.claimCard(state, joined.agentId, joined.cardId, sessionKey(caller.agent));
            if (!claimed.ok) claim = ` The card could not be claimed: ${claimed.reason}`;
          }
        }
        return {
          text: `Seated as ${joined.agentId} (${joined.kind}${joined.cardId ? `, card ${joined.cardId}` : ''}). Pass agentId="${joined.agentId}" to the office tools.${claim}`,
        };
      } catch (error) {
        return fail((error as Error).message);
      }
    }
    member = (await readRegistry(office)).members[caller.agent];
    if (member && isStale(member, await office.loadState())) member = undefined;
    if (!member && !OPEN.has(name)) return fail('Join first: call oficina_join with the ticket in your prompt.');
    if (member) await ensureBound(office, caller.agent, member);
    if (COORDINATOR_ONLY.has(name)) return fail(`${name} is for the coordinator. Ask through oficina_bus.`);
    if (member && member.kind !== 'work' && WORK_ONLY.has(name)) return fail(`A ${member.kind} seat is read-only.`);
    if (name === 'oficina_review' && (member?.kind !== 'review' || input.cardId !== member.cardId)) {
      return fail('Only the reviewer called for this card can record its verdict.');
    }
  } else {
    if (name === 'oficina_join') return fail('The coordinator does not join; only subagents do.');
    if (name === 'oficina_review') {
      return fail(
        'The coordinator cannot review: the verdict must come from an independent agent. Use oficina_call with purpose="review".',
      );
    }
    // Claude Code vouches for the main session (no agent_id), but only one window
    // coordinates an open run. `oficina_stop` stays reachable: halt, then takeover.
    if (!OPEN.has(name) && name !== 'oficina_stop') {
      if (!(await seatCoordinator(office, caller.session))) {
        return fail(
          '[OFICINA] another session coordinates this run. To take over: oficina_stop action="halt", then action="takeover".',
        );
      }
      if (name === 'oficina_plan' || name === 'oficina_dispatch') {
        await updateRegistry(office, (r) => {
          r.coordinator = caller.session;
          r.stop = { board: '', blocks: 0 };
        });
      }
    }
  }

  if (name === 'oficina_call') return call(office, callArgs.parse(input));

  const agentId = member?.agentId ?? COORDINATOR;
  // The schema decides whether this tool takes an agentId at all.
  if ('agentId' in ((def.args as z.ZodObject).shape ?? {})) input.agentId = agentId;

  const parsed = def.args.safeParse(input);
  if (!parsed.success) return fail(z.prettifyError(parsed.error));
  const result = await (def as unknown as OficinaTool).execute(parsed.data as never, {
    directory: office.paths.projectRoot,
    sessionID: caller.agent ? sessionKey(caller.agent) : caller.session,
    agent: agentId,
  });

  // The Stop hook follows the registry: keep it on whoever holds the seat now.
  if (!caller.agent && name === 'oficina_stop' && (await office.loadState()).coordinator?.sessionId === caller.session) {
    await updateRegistry(office, (r) => {
      r.coordinator = caller.session;
    });
  }

  let text = `${result.title}\n\n${result.output}`;
  if (name === 'oficina_dispatch') {
    const state = await office.loadState();
    const reviewers: string[] = [];
    for (const id of state.order) {
      if (state.cards[id]?.owner) reviewers.push(`${id} → ${await ensureIndependentReviewer(office, id)}`);
    }
    text += `\n\nIndependent reviewers: ${reviewers.join(', ') || 'none'}` + (await launchList(office));
  }
  return { text };
}
