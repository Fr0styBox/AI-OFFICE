/**
 * When a session is done with its seat. Core counts every binding against
 * `maxParallelAgents` until the host ends it, and OpenCode sessions outlive
 * their work, so nothing else frees the slot.
 */
import { type Office, type OfficeState } from 'ai-office-core';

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
export function finished(state: OfficeState, seat: Seat): boolean {
  const card = seat.cardId ? state.cards[seat.cardId] : undefined;
  if (!card) return true;
  if (seat.kind === 'review') return card.state !== 'review' || !!card.approval;
  return !BEING_WORKED.has(card.state);
}

/** A delivered worker sent to a teammate's card stays while that card is open (C13). */
function helping(state: OfficeState, seat: Seat): boolean {
  if (state.halt || (seat.kind ?? 'work') !== 'work') return false;
  const target = seat.assisted?.at(-1);
  return !!target && BEING_WORKED.has(state.cards[target]?.state ?? '');
}

export async function freeFinishedSeats(office: Office): Promise<void> {
  await office.ensureReady();
  await office.runUnderLock(async (state) => {
    const done = Object.entries(state.sessions).filter(
      // A retired seat (released, card kept) holds no slot and stays on the bus.
      ([, seat]) => !(seat.released && seat.cardId) && finished(state, seat) && !helping(state, seat),
    );
    if (done.length === 0) return;
    for (const [sessionId] of done) office.retireSeat(state, sessionId);
    await office.saveState(state);
  });
}
