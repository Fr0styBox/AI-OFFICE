/**
 * Teamwork rule: the choice lives in the engine (`core/desk/assist`); this only
 * adapts the Claude Code member to it.
 */
import { pickAssist as pickSeatAssist, type Assist, type Office, type OfficeState } from 'ai-office-core';
import type { Member, Registry } from './registry.js';

export { sendToAssist, type Assist } from 'ai-office-core';

export function pickAssist(
  office: Office,
  state: OfficeState,
  _registry: Registry,
  member: Member,
): Promise<Assist | undefined> {
  return pickSeatAssist(office, state, member);
}
