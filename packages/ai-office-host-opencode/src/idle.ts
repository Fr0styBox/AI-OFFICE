/**
 * What happens to a seat when its session stops, fails or gets mail (C04, C12,
 * C13, C17). What is owed and who to help are core rules; every counter lives on
 * the binding, so a plugin reload forgets nothing.
 */
import { CHANNELS, owed, pickAssist, sendToAssist, type Office, type OfficeState } from 'ai-office-core';
import { finished } from './seats.js';

/** Times an idle agent with something owed is sent back to it. */
const MAX_BLOCKS = 3;
/** The name peers write to when they address whoever coordinates. */
const COORDINATOR_ID = 'build';

/** `retire` keeps a delivered worker on the bus without a slot; else the seat ends. */
async function dropSeat(office: Office, sessionId: string, how: 'retire' | 'end' = 'end'): Promise<void> {
  const gone = await office.runUnderLock(async (state) => {
    const seat = state.sessions[sessionId];
    if (!seat) return undefined;
    if (how === 'retire') office.retireSeat(state, sessionId);
    else office.endSession(state, sessionId);
    await office.saveState(state);
    return seat;
  });
  // Only a writer holds the lease; a reviewer or helper must not release it.
  if (gone?.cardId && (gone.kind ?? 'work') === 'work') {
    await office.leases.release(gone.cardId, gone.agentId);
  }
}

/** A session that died keeps neither its slot nor its card lease. */
export const onSessionFailed = (office: Office, sessionId: string): Promise<void> => dropSeat(office, sessionId);

/**
 * A seated session went idle. Returns what to tell it: its new mail, then what
 * it still has to do. Undefined when there is neither.
 */
export async function onSeatIdle(office: Office, sessionId: string): Promise<string | undefined> {
  // Mail first: once the seat ends the session can no longer be told.
  const mail = await announceMail(office, sessionId);
  const order = await settleSeat(office, sessionId);
  return [mail, order].filter(Boolean).join('\n\n') || undefined;
}

/** Kept while the board may still need it, else its seat is freed. */
async function settleSeat(office: Office, sessionId: string): Promise<string | undefined> {
  const state = await office.loadState();
  const seat = state.sessions[sessionId];
  if (!seat) return undefined;

  const reasons = await owed(office, state, seat);
  if (reasons.length > 0) {
    const blocks = seat.blocks ?? 0;
    if (blocks >= MAX_BLOCKS) {
      await dropSeat(office, sessionId);
      return undefined;
    }
    await office.runUnderLock(async (fresh) => {
      const current = fresh.sessions[sessionId];
      if (!current) return;
      current.blocks = blocks + 1;
      await office.saveState(fresh);
    });
    return `[OFICINA] AI-OFFICE: you are not done. ${reasons.join('. ')}.`;
  }

  // Already off the slot count: it stays reachable.
  if (seat.released && seat.cardId) return undefined;
  // A helper owes only the answers it was asked for.
  if (seat.kind !== 'help' && !finished(state, seat)) return undefined;

  const target = await pickAssist(office, state, seat);
  if (!target) {
    await dropSeat(office, sessionId, 'retire');
    return undefined;
  }
  await office.runUnderLock(async (fresh) => {
    const current = fresh.sessions[sessionId];
    if (!current) return;
    (current.assisted ??= []).push(target.card.id);
    await office.saveState(fresh);
  });
  return sendToAssist(office, seat, target);
}

/**
 * Bus messages this session has not been told about, marked as told. A session
 * that neither holds a seat nor coordinates has no mail.
 */
export async function announceMail(office: Office, sessionId: string): Promise<string | undefined> {
  const state = await office.loadState();
  const holder = holderOf(state, sessionId);
  if (!holder) return undefined;
  const seen = new Set(holder.notified);
  const fresh = (await office.bus.receive(holder.agentId, [CHANNELS.peer, CHANNELS.command, CHANNELS.arch])).filter(
    (m) => !seen.has(m.id) && m.from !== holder.agentId,
  );
  if (fresh.length === 0) return undefined;
  await office.runUnderLock(async (locked) => {
    const current = locked.sessions[sessionId] ?? locked.coordinator;
    if (!current) return;
    (current.notified ??= []).push(...fresh.map((m) => m.id));
    await office.saveState(locked);
  });
  return (
    `AI-OFFICE bus: ${fresh.length} new message(s) for ${holder.agentId}: ` +
    fresh.map((m) => `[${m.kind}] from ${m.from} about ${m.subject || '-'} (id ${m.id})`).join('; ') +
    '. Read them with oficina_bus action=receive.'
  );
}

function holderOf(state: OfficeState, sessionId: string): { agentId: string; notified: string[] } | undefined {
  const seat = state.sessions[sessionId];
  if (seat) return { agentId: seat.agentId, notified: seat.notified ?? [] };
  if (state.coordinator?.sessionId !== sessionId) return undefined;
  return { agentId: COORDINATOR_ID, notified: state.coordinator.notified };
}
