import { describe, it, expect } from "vitest"
import { authorizeTool } from "../src/desk/policy.js"
import type { Caller } from "../src/desk/identity.js"
import { buildTools } from "../src/tools/index.js"

const caller = (kind: Caller["kind"]): Caller => ({
  kind,
  agentId: kind === "child" || kind === "root" ? null : `id-${kind}`,
  cardId: kind === "work" || kind === "review" || kind === "help" ? "T-00" : null,
})
const KINDS = ["coordinator", "root", "child", "work", "review", "help"] as const

const ANY_SEAT = ["coordinator", "work", "review", "help"]
/** tool (con args) → kinds permitidos. Cubre cada tool registrada. */
const TABLE: Array<[string, Record<string, unknown>, string[]]> = [
  ["oficina_board", {}, [...KINDS]],
  ["oficina_status", {}, [...KINDS]],
  ["oficina_plan", {}, ["coordinator", "root"]],
  ["oficina_dispatch", {}, ["coordinator"]],
  ["oficina_call", {}, ["coordinator"]],
  ["oficina_gate", {}, ["coordinator"]],
  ["oficina_bus_cleanup", {}, ["coordinator"]],
  ["oficina_stop", { action: "resume" }, ["coordinator"]],
  ["oficina_stop", { action: "release" }, ["coordinator"]],
  ["oficina_stop", { action: "halt" }, ["coordinator", "root"]],
  ["oficina_stop", {}, ["coordinator", "root"]],
  ["oficina_stop", { action: "takeover" }, ["root"]],
  ["oficina_assign", {}, ["work"]],
  ["oficina_submit", {}, ["work"]],
  ["oficina_next", {}, ["work"]],
  ["oficina_review", { cardId: "T-00" }, ["review"]],
  ["oficina_mesa", { action: "claim" }, ["work"]],
  ["oficina_mesa", { action: "view" }, ANY_SEAT],
  ["oficina_bus", { action: "send" }, ANY_SEAT],
  ["oficina_evidence", {}, ANY_SEAT],
  ["oficina_spawn", {}, ANY_SEAT],
  ["oficina_escalate", {}, ANY_SEAT],
  ["oficina_brief", {}, ANY_SEAT],
  ["oficina_ficha", {}, ANY_SEAT],
]

describe("C02 authorizeTool", () => {
  it("la tabla cubre todas las tools del core", () => {
    const covered = new Set(TABLE.map(([tool]) => tool))
    for (const name of Object.keys(buildTools({} as never))) expect(covered, name).toContain(name)
  })

  for (const [tool, args, allowed] of TABLE) {
    it(`${tool} ${JSON.stringify(args)} → ${allowed.join(",")}`, () => {
      for (const kind of KINDS) {
        expect(authorizeTool(caller(kind), tool, args).ok, kind).toBe(allowed.includes(kind))
      }
    })
  }

  it("el reviewer solo revisa su card", () => {
    expect(authorizeTool(caller("review"), "oficina_review", { cardId: "T-99" }).ok).toBe(false)
  })

  it("el agentId de salida es siempre el del caller", () => {
    const out = authorizeTool(caller("work"), "oficina_submit", { agentId: "build", cardId: "T-00" })
    expect(out.ok && out.args.agentId).toBe("id-work")
  })

  it("release conserva el objetivo aparte de la identidad", () => {
    const out = authorizeTool(caller("coordinator"), "oficina_stop", { action: "release", agentId: "ana" })
    expect(out.ok && out.args).toMatchObject({ agentId: "id-coordinator", targetAgentId: "ana" })
  })

  it("el rechazo dice qué rol hace falta", () => {
    const out = authorizeTool(caller("work"), "oficina_gate", {})
    expect(out.ok === false && out.reason).toContain("solo coordinador")
  })
})
