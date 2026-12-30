/**
 * Quién llama. La identidad sale de la sesión que informa el host, nunca de lo
 * que escribió el modelo.
 */
import type { OfficeState, SeatKind } from "../types.js"

export interface Caller {
  kind: SeatKind | "coordinator" | "root" | "child"
  agentId: string | null
  cardId: string | null
}

/**
 * `root` = sin asiento y sin sesión padre. `child` = sin asiento y con padre.
 * Un asiento manda sobre lo demás.
 */
export function resolveCaller(state: OfficeState, sessionId: string, isChild: boolean): Caller {
  const seat = state.sessions[sessionId]
  if (seat) return { kind: seat.kind ?? "work", agentId: seat.agentId, cardId: seat.cardId }
  if (state.coordinator?.sessionId === sessionId) return { kind: "coordinator", agentId: null, cardId: null }
  return { kind: isChild ? "child" : "root", agentId: null, cardId: null }
}

/** Corrida con cards que todavía no terminó. */
export function isRunOpen(state: OfficeState): boolean {
  if (state.status === "delivered" || state.status === "abandoned") return false
  return Object.values(state.cards).some((c) => c.state !== "done")
}

export class ActiveWorkersError extends Error {
  constructor(readonly active: number) {
    super(
      `hay ${active} worker(s) activos en esta corrida: un plan nuevo les cambiaría las cards. ` +
        `Frená primero con oficina_stop action=halt y volvé a planificar.`,
    )
    this.name = "ActiveWorkersError"
  }
}
