/**
 * Qué puede llamar cada quién (C02, C09). Función pura: la única tabla de roles
 * para todos los hosts.
 */
import type { Caller } from "./identity.js"

export type Authorization = { ok: true; args: Record<string, unknown> } | { ok: false; reason: string }

type Kind = Caller["kind"]

const EVERYONE: Kind[] = ["coordinator", "root", "child", "work", "review", "help"]
const SEATED: Kind[] = ["coordinator", "work", "review", "help"]
const COORDINATOR: Kind[] = ["coordinator"]
const WORKER: Kind[] = ["work"]

const NAMES: Record<Kind, string> = {
  coordinator: "coordinador",
  root: "sesión raíz",
  child: "sesión hija",
  work: "worker",
  review: "reviewer",
  help: "ayudante",
}

function allowedFor(tool: string, args: Record<string, unknown>): Kind[] {
  switch (tool) {
    case "oficina_board":
    case "oficina_status":
      return EVERYONE
    case "oficina_plan":
      return ["coordinator", "root"]
    case "oficina_dispatch":
    case "oficina_call":
    case "oficina_gate":
    case "oficina_bus_cleanup":
      return COORDINATOR
    case "oficina_stop":
      if (args.action === "takeover") return ["root"]
      return args.action === "resume" || args.action === "release" ? COORDINATOR : ["coordinator", "root"]
    case "oficina_assign":
    case "oficina_submit":
    case "oficina_next":
      return WORKER
    case "oficina_review":
      return ["review"]
    case "oficina_mesa":
      return args.action === "claim" ? WORKER : SEATED
    default:
      return SEATED
  }
}

export function authorizeTool(caller: Caller, tool: string, args: Record<string, unknown>): Authorization {
  const allowed = allowedFor(tool, args)
  if (!allowed.includes(caller.kind)) {
    const need = allowed.map((k) => NAMES[k]).join(" o ")
    return { ok: false, reason: `[OFICINA] ${tool}: solo ${need} (sos ${NAMES[caller.kind]}).` }
  }
  if (tool === "oficina_review" && args.cardId !== caller.cardId) {
    return { ok: false, reason: `[OFICINA] solo el reviewer llamado para ${String(args.cardId)} registra su veredicto.` }
  }
  const out = { ...args }
  // En `release`, el agentId que escribió el modelo nombra al objetivo.
  if (tool === "oficina_stop" && args.action === "release") out.targetAgentId = args.targetAgentId ?? args.agentId
  if (caller.agentId !== null) out.agentId = caller.agentId
  return { ok: true, args: out }
}
