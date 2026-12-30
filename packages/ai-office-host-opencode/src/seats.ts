/**
 * When a session is done with its seat. Core counts every binding against
 * `maxParallelAgents` until the host ends it, and OpenCode sessions outlive
 * their work, so nothing else frees the slot.
 */
import { owed, type Office, type OfficeState } from 'ai-office-core';

type Seat = OfficeState['sessions'][string];

/** States in which the owner of a card still has work to do on it. */
const BEING_WORKED = new Set(['todo', 'in_progress', 'rework', 'blocked']);

/** Tools that need free slots, or a card with nobody stale on it. */
export const SEAT_TOOLS = new Set([
  'oficina_plan',
  'oficina_dispatch',
  'oficina_spawn',
  'oficina_review',
  'oficina_call',
]);

/** Released, delivered or already ruled on. */
function finished(state: OfficeState, seat: Seat): boolean {
  const card = seat.cardId ? state.cards[seat.cardId] : undefined;
  if (!card) return true;
  if (seat.kind === 'review') return card.state !== 'review' || !!card.approval;
  return !BEING_WORKED.has(card.state);
}

export async function freeFinishedSeats(office: Office): Promise<void> {
  await office.ensureReady();
  await office.runUnderLock(async (state) => {
    const done = Object.entries(state.sessions).filter(([, seat]) => finished(state, seat));
    if (done.length === 0) return;
    for (const [sessionId] of done) office.endSession(state, sessionId);
    await office.saveState(state);
  });
}

/** A session went idle: its seat is kept only while it still owes something. */
export async function freeIdleSeat(office: Office, sessionId: string): Promise<void> {
  await office.runUnderLock(async (state) => {
    const seat = state.sessions[sessionId];
    if (!seat) return;
    // A helper owes only the answers it was asked for.
    if (seat.kind !== 'help' && !finished(state, seat)) return;
    if ((await owed(office, state, seat)).length > 0) return;
    office.endSession(state, sessionId);
    await office.saveState(state);
  });
}
