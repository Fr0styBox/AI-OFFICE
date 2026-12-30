/**
 * Regla de equipo (C13): un worker que entregó no se va mientras un compañero
 * sigue trabajando. Va a la card con más por hacer.
 */
import { CHANNELS } from "../bus.js"
import type { Office } from "../office.js"
import type { Card, OfficeState, SeatKind } from "../types.js"

const BEING_WORKED = new Set(["todo", "in_progress", "rework"])

export interface Assist {
  card: Card
  owner: string
  missing: number
}

/** El asiento que pregunta: un `SessionBinding` o su equivalente en el host. */
export interface Helper {
  agentId: string
  kind?: SeatKind
  assisted?: string[]
}

/** Cards esperando un asiento: un reviewer por lanzar o un rework sin nadie. */
function waitingForSeat(state: OfficeState): number {
  const seated = Object.values(state.sessions).filter((s) => !s.released)
  return state.order.filter((id) => {
    const card = state.cards[id]
    if (!card) return false
    // El asiento del autor no cuenta: la card en review espera a su reviewer.
    if (card.state === "review") return !card.approval && !seated.some((s) => s.kind === "review" && s.cardId === card.id)
    return card.state === "rework" && !seated.some((s) => s.agentId === card.owner)
  }).length
}

/**
 * La card compañera con más criterios obligatorios sin evidencia a la que este
 * asiento todavía no ayudó. Nada si el asiento hace falta para otra cosa.
 */
export async function pickAssist(office: Office, state: OfficeState, helper: Helper): Promise<Assist | undefined> {
  if ((helper.kind ?? "work") !== "work" || state.halt) return undefined
  if (Object.values(state.sessions).some((s) => s.agentId === helper.agentId && s.assistOrdered)) return undefined
  const sessions = Object.values(state.sessions).filter((s) => !s.released)
  const free = (state.maxParallelAgents ?? sessions.length) - sessions.length
  if (waitingForSeat(state) > free) return undefined

  const seated = new Set(sessions.filter((s) => (s.kind ?? "work") === "work").map((s) => s.agentId))
  // Lo que el core ya ordenó (en submit) no se vuelve a ordenar desde el host.
  const assisted = new Set([
    ...(helper.assisted ?? []),
    ...Object.values(state.sessions)
      .filter((s) => s.agentId === helper.agentId)
      .flatMap((s) => s.assisted ?? []),
  ])
  const candidates: Assist[] = []
  for (const id of state.order) {
    const card = state.cards[id]
    if (!card?.owner || card.owner === helper.agentId || !BEING_WORKED.has(card.state)) continue
    if (!seated.has(card.owner) || assisted.has(card.id)) continue
    const graph = await office.evidence.graph(card)
    candidates.push({ card, owner: card.owner, missing: graph.missingMandatory.length })
  }
  // Estable: el empate conserva el orden del tablero.
  return candidates.sort((a, b) => b.missing - a.missing)[0]
}

/** Avisa al owner que llega ayuda y devuelve la orden para quien ayuda. */
export async function sendToAssist(office: Office, helper: Helper, target: Assist): Promise<string> {
  await office.bus.send(CHANNELS.peer, {
    from: helper.agentId,
    to: [target.owner],
    kind: "HELP_ACCEPT",
    subject: target.card.id,
    body: { offer: `I finished my card and I am now helping you with ${target.card.id}.` },
  })
  return (
    `AI-OFFICE: your card is delivered, but the team is not done. Help ${target.owner} with card ` +
    `${target.card.id} "${target.card.title}" (${target.missing} criteria still without evidence: ` +
    `${target.card.acceptance.join("; ")}). Read what it needs, do the research or verification that ` +
    `saves them time, and send your findings with oficina_bus action=send to ["${target.owner}"] ` +
    `subject="${target.card.id}". Their files stay theirs: you cannot edit them.`
  )
}
