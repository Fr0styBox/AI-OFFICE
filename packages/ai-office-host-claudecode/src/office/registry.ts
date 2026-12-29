/**
 * Claude Code identity registry, shared by the MCP server and the hooks.
 *
 * Both run as separate processes, so everything lives on disk under
 * `.oficina/cc/` and every mutation happens under a lock.
 */
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { Office, withLock, readJson, writeJsonAtomic, exists } from 'ai-office-core';
import type { OfficeState } from 'ai-office-core';

/** Where Claude Code offices materialize agents. `.opencode/` belongs to OpenCode. */
export const AGENTS_DIR = path.join('.oficina', 'agents');

/** Office identity of the main Claude Code session. */
export const COORDINATOR = 'build';

/** `work` edits inside its card scope; `review` and `help` are read-only. */
export type TicketKind = 'work' | 'review' | 'help';

export interface Ticket {
  id: string;
  kind: TicketKind;
  agentId: string;
  cardId: string | null;
  name: string;
  prompt: string;
}

export interface Member {
  agentId: string;
  cardId: string | null;
  kind: TicketKind;
  /** How many times SubagentStop already sent this agent back to work. */
  blocks: number;
  /** Bus message ids already pushed into its context. */
  notified: string[];
  /** Teammate cards this member was already sent to help with. */
  assisted?: string[];
}

export interface Registry {
  /** Claude Code session id of the coordinator. */
  coordinator: string | null;
  tickets: Record<string, Ticket>;
  /** Keyed by Claude Code `agent_id`. */
  members: Record<string, Member>;
  coordinatorNotified: string[];
  /** Stop-hook bookkeeping: blocks since the board last changed. */
  stop: { board: string; blocks: number };
}

const empty = (): Registry => ({
  coordinator: null,
  tickets: {},
  members: {},
  coordinatorNotified: [],
  stop: { board: '', blocks: 0 },
});

export const sessionKey = (ccAgentId: string): string => `cc:${ccAgentId}`;
export const ticketKey = (ticketId: string): string => `ticket:${ticketId}`;
export const newTicketId = (): string => `tk-${randomBytes(6).toString('hex')}`;

/** Matches the line the coordinator passes as the `Agent` prompt. */
export const TICKET_PATTERN = /AI-OFFICE ticket (tk-[0-9a-f]{12})/;

export function createOffice(projectDir: string): Office {
  return new Office({
    cwd: projectDir,
    agentsDir: AGENTS_DIR,
    // The server process cannot launch a subagent itself. It records a ticket;
    // the coordinator launches it with the Agent tool and the hook fills in
    // the briefing.
    spawner: async ({ agentName, prompt, agentId, cardId }) => {
      if (!agentId) return false;
      const office = createOffice(projectDir);
      await office.init();
      const ticket = await addTicket(office, {
        kind: 'work',
        agentId,
        cardId: cardId || null,
        name: agentName,
        prompt,
      });
      return { id: ticketKey(ticket.id) };
    },
  });
}

const registryFile = (office: Office): string => path.join(office.paths.officeDir, 'cc', 'registry.json');

export async function readRegistry(office: Office): Promise<Registry> {
  const result = await readJson<Registry>(registryFile(office));
  return result.ok ? { ...empty(), ...result.value } : empty();
}

/** True when this project already has a Claude Code office. Creates nothing. */
export function hasRegistry(office: Office): boolean {
  return exists(registryFile(office));
}

export async function updateRegistry<T>(office: Office, mutate: (registry: Registry) => T): Promise<T> {
  const file = registryFile(office);
  return withLock(`${file}.lock`, async () => {
    const registry = await readRegistry(office);
    const result = mutate(registry);
    await writeJsonAtomic(file, registry);
    return result;
  });
}

/** Adds a ticket, replacing an unlaunched one for the same agent, card and kind. */
export function addTicket(office: Office, input: Omit<Ticket, 'id'>): Promise<Ticket> {
  return updateRegistry(office, (registry) => {
    const previous = Object.values(registry.tickets).find(
      (t) => t.agentId === input.agentId && t.cardId === input.cardId && t.kind === input.kind,
    );
    const ticket: Ticket = { ...input, id: previous?.id ?? newTicketId() };
    registry.tickets[ticket.id] = ticket;
    return ticket;
  });
}

/** Turns a ticket into a live member bound to a Claude Code subagent. */
export async function join(office: Office, ccAgentId: string, ticketId: string): Promise<Member> {
  const member = await updateRegistry(office, (registry) => {
    const existing = registry.members[ccAgentId];
    const ticket = registry.tickets[ticketId];
    if (existing) {
      if (!ticket) return existing;
      if (ticket.agentId !== existing.agentId) {
        throw new Error(`This subagent already works as ${existing.agentId}; it cannot take another identity.`);
      }
    }
    if (!ticket) throw new Error(`Unknown or already used ticket: ${ticketId}`);
    delete registry.tickets[ticketId];
    const joined: Member = {
      agentId: ticket.agentId,
      cardId: ticket.cardId,
      kind: ticket.kind,
      blocks: 0,
      notified: existing?.notified ?? [],
      assisted: existing?.assisted ?? [],
    };
    registry.members[ccAgentId] = joined;
    return joined;
  });
  await office.runUnderLock(async (state) => {
    office.endSession(state, ticketKey(ticketId));
    office.bindSession(state, sessionKey(ccAgentId), member.agentId, member.cardId);
    await office.saveState(state);
  });
  return member;
}

/** Re-binds a member whose slot was freed on stop (resumed with SendMessage). */
export async function ensureBound(office: Office, ccAgentId: string, member: Member): Promise<OfficeState> {
  const state = await office.loadState();
  if (state.sessions[sessionKey(ccAgentId)]) return state;
  await office.runUnderLock(async (fresh) => {
    office.bindSession(fresh, sessionKey(ccAgentId), member.agentId, member.cardId);
    await office.saveState(fresh);
  });
  return office.loadState();
}

/** Short signature of the board, to tell progress from a stuck loop. */
export function boardSignature(state: OfficeState): string {
  const cards = state.order.map((id) => `${id}:${state.cards[id]?.state}:${state.cards[id]?.attempts}`);
  return createHash('sha1').update(cards.join('|')).digest('hex');
}
