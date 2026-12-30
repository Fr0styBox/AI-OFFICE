/** Lo que todavía retiene a un asiento en la mesa (C04, C12). */
import { CHANNELS } from "../bus.js"
import type { Office } from "../office.js"
import type { OfficeState, SeatKind } from "../types.js"

const UNDELIVERED = new Set(["todo", "in_progress", "rework"])

export async function owed(
  office: Office,
  state: OfficeState,
  seat: { agentId: string; cardId: string | null; kind?: SeatKind },
): Promise<string[]> {
  // Con el freno puesto nadie queda retenido.
  if (state.halt) return []
  const card = seat.cardId ? state.cards[seat.cardId] : undefined
  const kind = seat.kind ?? "work"
  const reasons: string[] = []
  if (card && kind === "work" && card.owner === seat.agentId && UNDELIVERED.has(card.state)) {
    reasons.push(
      `card ${card.id} is ${card.state}: add evidence for each criterion (oficina_evidence) and hand it in (oficina_submit), or ask for help / escalate`,
    )
  }
  if (card && kind === "review" && card.state === "review" && !card.approval) {
    reasons.push(`card ${card.id} still has no verdict: record it with oficina_review`)
  }
  const asked = (await office.bus.receive(seat.agentId, [CHANNELS.peer, CHANNELS.command, CHANNELS.arch])).filter(
    (m) => (m.kind === "HELP_REQUEST" || m.kind === "QUESTION") && m.to.includes(seat.agentId),
  )
  if (asked.length > 0) {
    reasons.push(`${asked.length} request(s) from peers are unanswered: oficina_bus receive, then oficina_mesa respond`)
  }
  return reasons
}
