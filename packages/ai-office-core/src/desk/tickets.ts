/**
 * Tickets de lanzamiento (C09, C19) para hosts que no crean sesiones desde el
 * motor: el agente recibe el briefing del motor, ocupa un slot reservado y el
 * ticket sienta una sola vez.
 */
import { randomBytes } from "node:crypto"
import type { Office } from "../office.js"
import { DEFAULT_MAX_PARALLEL_AGENTS, type OfficeState, type SeatKind, type SessionBinding, type Ticket } from "../types.js"

/** Cuánto retiene un slot un lanzamiento autorizado que todavía no se sentó. */
export const LAUNCH_TTL_MS = 10 * 60_000

/** La línea que el coordinador pasa como prompt del agente lanzado. */
export const TICKET_PATTERN = /AI-OFFICE ticket (tk-[0-9a-f]{12})/

const launchKey = (ticketId: string): string => `launch:${ticketId}`
/** Slot que retiene el dispatch mientras el host no lanza (ver `spawnAgent`). */
export const ticketSessionKey = (ticketId: string): string => `ticket:${ticketId}`

export function isExpiredLaunch(state: OfficeState, ledgerKey: string, now: number): boolean {
  if (!ledgerKey.startsWith("launch:")) return false
  const claimedAt = state.tickets?.[ledgerKey.slice("launch:".length)]?.claimedAt
  return !claimedAt || now - Date.parse(claimedAt) > LAUNCH_TTL_MS
}

function liveTicket(state: OfficeState, id: string): Ticket | undefined {
  const ticket = state.tickets?.[id]
  return ticket && ticket.runId === state.runId ? ticket : undefined
}

/** Emite un ticket; reemplaza (mismo id) al no usado del mismo agente, card y kind. */
export function issueTicket(
  office: Office,
  input: { kind: SeatKind; agentId: string; cardId: string | null; prompt: string },
): Promise<Ticket> {
  return office.runUnderLock(async (state) => {
    const previous = Object.values(state.tickets ?? {}).find(
      (t) => t.runId === state.runId && t.agentId === input.agentId && t.cardId === input.cardId && t.kind === input.kind,
    )
    const ticket: Ticket = {
      ...input,
      id: previous?.id ?? `tk-${randomBytes(6).toString("hex")}`,
      runId: state.runId,
      issuedAt: new Date(office.now()).toISOString(),
      ...(previous?.claimedAt ? { claimedAt: previous.claimedAt } : {}),
    }
    ;(state.tickets ??= {})[ticket.id] = ticket
    await office.saveState(state)
    return ticket
  })
}

/** Autoriza un lanzamiento nativo: exige ticket, reserva el slot y devuelve el briefing del motor. */
export function claimLaunch(
  office: Office,
  launchPrompt: string,
): Promise<{ ok: true; briefing: string; ticket: Ticket } | { ok: false; reason: string }> {
  const id = TICKET_PATTERN.exec(launchPrompt)?.[1]
  return office.runUnderLock(async (state) => {
    const refuse = (reason: string) => ({ ok: false as const, reason })
    if (state.halt) return refuse(`la corrida está detenida: ${state.halt.reason}`)
    if (!id) return refuse("lanzamiento sin ticket: pedí uno a la oficina (oficina_dispatch u oficina_call)")
    const ticket = liveTicket(state, id)
    if (!ticket) return refuse(`ticket ${id} desconocido, usado o de otra corrida`)

    const key = launchKey(id)
    const now = office.now()
    if (ticket.claimedAt && !isExpiredLaunch(state, key, now)) return refuse(`ticket ${id} ya se lanzó`)
    if (!state.sessions[ticketSessionKey(id)]) {
      delete state.reservationLedger?.[key]
      const cap = state.maxParallelAgents ?? state.maxAgents ?? DEFAULT_MAX_PARALLEL_AGENTS
      const active = office.countActiveWorkers(state)
      if (active >= cap) return refuse(`cupo lleno (${active}/${cap} agentes activos)`)
      ;(state.reservationLedger ??= {})[key] = 1
    }
    ticket.claimedAt = new Date(now).toISOString()
    await office.saveState(state)
    return { ok: true as const, briefing: ticket.prompt, ticket }
  })
}

/** Sienta una sesión con un ticket. Un solo uso. */
export function joinTicket(office: Office, sessionId: string, ticketId: string): Promise<SessionBinding> {
  return office.runUnderLock(async (state) => {
    const ticket = liveTicket(state, ticketId)
    if (!ticket) throw new Error(`Ticket desconocido, usado o de otra corrida: ${ticketId}`)
    delete state.tickets![ticketId]
    delete state.reservationLedger?.[launchKey(ticketId)]
    if (state.reservationLedger && Object.keys(state.reservationLedger).length === 0) delete state.reservationLedger
    office.endSession(state, ticketSessionKey(ticketId))
    office.bindSession(state, sessionId, ticket.agentId, ticket.cardId, ticket.kind)
    await office.saveState(state)
    return state.sessions[sessionId]!
  })
}
