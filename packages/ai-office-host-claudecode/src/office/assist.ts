/**
 * Teamwork rule: a worker that has delivered its own card does not leave while a
 * teammate is still working. It is sent to the card with the most left to do.
 */
import { CHANNELS, type Card, type Office, type OfficeState } from 'ai-office-core';
import type { Member, Registry } from './registry.js';

const BEING_WORKED = new Set(['todo', 'in_progress', 'rework']);

export interface Assist {
  card: Card;
  owner: string;
  missing: number;
}

/** Cards in the queue for a seat: a reviewer to launch, or a card nobody is on. */
function waitingForSeat(state: OfficeState): number {
  const seated = Object.values(state.sessions);
  return state.order
    .map((id) => state.cards[id]!)
    .filter((card) => {
      if (!card) return false;
      if (card.state === 'review') return !card.approval && !seated.some((s) => s.cardId === card.id);
      return card.state === 'rework' && !seated.some((s) => s.agentId === card.owner);
    }).length;
}

/**
 * The teammate card with most mandatory criteria still without evidence that this
 * member has not helped yet. Returns nothing when the seat is needed elsewhere.
 */
export async function pickAssist(
  office: Office,
  state: OfficeState,
  registry: Registry,
  member: Member,
): Promise<Assist | undefined> {
  if (member.kind !== 'work' || state.halt) return undefined;
  const sessions = Object.values(state.sessions);
  const free = (state.maxParallelAgents ?? sessions.length) - sessions.length;
  if (waitingForSeat(state) > free) return undefined;

  const seated = new Set(
    Object.values(registry.members)
      .filter((m) => m.kind === 'work' && sessions.some((s) => s.agentId === m.agentId))
      .map((m) => m.agentId),
  );
  const candidates: Assist[] = [];
  for (const id of state.order) {
    const card = state.cards[id];
    if (!card?.owner || card.owner === member.agentId || !BEING_WORKED.has(card.state)) continue;
    if (!seated.has(card.owner) || member.assisted?.includes(card.id)) continue;
    const graph = await office.evidence.graph(card);
    candidates.push({ card, owner: card.owner, missing: graph.missingMandatory.length });
  }
  // Stable: ties keep board order.
  return candidates.sort((a, b) => b.missing - a.missing)[0];
}

/** Tells the owner help is coming and returns the order for the helper. */
export async function sendToAssist(office: Office, member: Member, target: Assist): Promise<string> {
  await office.bus.send(CHANNELS.peer, {
    from: member.agentId,
    to: [target.owner],
    kind: 'HELP_ACCEPT',
    subject: target.card.id,
    body: { offer: `I finished my card and I am now helping you with ${target.card.id}.` },
  });
  return (
    `AI-OFFICE: your card is delivered, but the team is not done. Help ${target.owner} with card ` +
    `${target.card.id} "${target.card.title}" (${target.missing} criteria still without evidence: ` +
    `${target.card.acceptance.join('; ')}). Read what it needs, do the research or verification that ` +
    `saves them time, and send your findings with oficina_bus action=send to ["${target.owner}"] ` +
    `subject="${target.card.id}". Their files stay theirs: you cannot edit them.`
  );
}
