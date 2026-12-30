/** Rework de T-00: dependencias y claim al sentar, lease, una sola orden de ayuda y mesa. */
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import path from "node:path"
import os from "node:os"
import fs from "node:fs/promises"
import { Office } from "../src/office.js"
import { buildTools, type OficinaTool, type ToolHooks } from "../src/tools/index.js"
import { dispatchOffice } from "../src/dispatch.js"
import { pickAssist } from "../src/desk/assist.js"
import { checkCall } from "../src/desk/guard.js"
import { issueTicket, joinTicket } from "../src/desk/tickets.js"
import { ensureIndependentReviewer } from "../src/desk/reviewer.js"
import { DEFAULT_LIMITS } from "../src/types.js"

let tmp: string
let office: Office
let tools: Record<string, OficinaTool>
const hooks: ToolHooks = { isChildSession: (sid) => sid !== "root" }

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "oficina-seat-"))
  await fs.writeFile(path.join(tmp, "package.json"), '{"name":"t"}')
  office = new Office({ cwd: tmp, limits: DEFAULT_LIMITS })
  await office.init()
  tools = buildTools(office, hooks)
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

const card = (title: string, dependsOn: string[] = []) => ({
  title,
  type: "implementation" as const,
  role: `${title}-engineer`,
  scope: { mayTouch: [`${title}/**`], forbidden: [] },
  acceptance: ["a"],
  gate: "npm test",
  requiredCapabilities: [],
  dependsOn,
})

async function call(name: string, args: Record<string, unknown>, sessionID: string) {
  const def = tools[name]!
  const parsed = (def.args as { parse(v: unknown): unknown }).parse(args)
  return (await def.execute(parsed as never, { directory: tmp, sessionID, agent: "build" })).output
}

async function team(cards: ReturnType<typeof card>[], cap = 4) {
  await call("oficina_plan", { objective: "o", maxParallelAgents: cap, cards }, "root")
  await dispatchOffice(office, await office.loadState(), {
    projectRoot: tmp, catalog: [], objective: "o", maxAgents: cap,
    maxComplements: 0, minCoverage: 0.3, existing: [],
  })
  const state = await office.loadState()
  return state.order.map((id) => state.cards[id]!.owner)
}

const ticketFor = (agentId: string, cardId: string, kind: "work" | "review" = "work") =>
  issueTicket(office, { kind, agentId, cardId, prompt: "p" })
async function seat(sessionId: string, agentId: string, cardId: string, kind: "work" | "review" = "work") {
  await joinTicket(office, sessionId, (await ticketFor(agentId, cardId, kind)).id)
}

describe("C05 dependencias", () => {
  it("el despacho no asigna un dependiente", async () => {
    const owners = await team([card("x"), card("y", ["T-00"])])
    expect(owners[0]).toBeTruthy()
    expect(owners[1]).toBeNull()
  })

  it("sentar un dependiente se niega, no consume el ticket y no deja asiento", async () => {
    const [ana] = await team([card("x"), card("y", ["T-00"])])
    const ticket = await ticketFor(ana!, "T-01")
    await expect(joinTicket(office, "s-early", ticket.id)).rejects.toThrow(/dependencias/)
    let state = await office.loadState()
    expect(state.sessions["s-early"]).toBeUndefined()
    expect(state.tickets?.[ticket.id]).toBeDefined()
    expect(state.cards["T-01"]!.state).toBe("todo")

    state.cards["T-00"]!.state = "done"
    await office.saveState(state)
    await joinTicket(office, "s-late", ticket.id)
    state = await office.loadState()
    expect(state.cards["T-01"]!.state).toBe("in_progress")
  })

  it("no se sienta un worker sobre la card de otro", async () => {
    const [, beto] = await team([card("x"), card("y")])
    const ticket = await ticketFor(beto!, "T-00")
    await expect(joinTicket(office, "s-x", ticket.id)).rejects.toThrow(/pertenece/)
    const state = await office.loadState()
    expect(state.sessions["s-x"]).toBeUndefined()
    expect(state.tickets?.[ticket.id]).toBeDefined()
  })
})

describe("retireSeat", () => {
  it("libera el lease de la card", async () => {
    const [ana] = await team([card("x")])
    await seat("s-ana", ana!, "T-00")
    expect(await office.leases.acquire("T-00", "otro")).toBeUndefined()
    await office.runUnderLock(async (state) => {
      await office.retireSeat(state, "s-ana")
      await office.saveState(state)
    })
    expect(await office.leases.acquire("T-00", "otro")).toBeDefined()
  })
})

describe("C13 una sola orden", () => {
  it("después de la orden de submit, el hook del host no saca otra", async () => {
    const [ana, beto, caro] = await team([card("x"), card("y"), card("z")], 6)
    await seat("s-ana", ana!, "T-00")
    await seat("s-beto", beto!, "T-01")
    await seat("s-caro", caro!, "T-02")
    const out = await call("oficina_submit", { agentId: ana, cardId: "T-00", handoff: "h", evidence: "e" }, "s-ana")
    expect(out).toContain("Help ")
    const state = await office.loadState()
    expect(await pickAssist(office, state, state.sessions["s-ana"]!)).toBeUndefined()
    // Codex pasa su propio miembro, no el binding.
    expect(await pickAssist(office, state, { agentId: ana!, assisted: [] })).toBeUndefined()
  })
})

describe("C03 mesa desde un asiento", () => {
  it("view, read, respond, offer y claim; el segundo claim se rechaza; una hija sin asiento no entra", async () => {
    const [ana, beto] = await team([card("x"), card("y")])
    await seat("s-ana", ana!, "T-00")
    await seat("s-beto", beto!, "T-01")
    const mesa = (args: Record<string, unknown>, sid: string) => call("oficina_mesa", args, sid)

    expect(await mesa({ agentId: ana, action: "view" }, "s-ana")).toContain("T-01")
    const asked = await office.bus.requestHelp({ from: beto!, to: [ana!], cardId: "T-01", need: "ojo", whyMe: "w" })
    expect(await mesa({ agentId: ana, action: "read" }, "s-ana")).toContain("ojo")
    expect(await mesa({ agentId: ana, action: "respond", messageId: asked.id, kind: "HELP_ACCEPT" }, "s-ana")).toContain("Publicado")
    expect(await mesa({ agentId: ana, action: "offer", to: [beto] }, "s-ana")).toContain("Publicado")
    expect(await mesa({ agentId: ana, action: "claim", cardId: "T-00" }, "s-ana")).toContain("Reclamaste")
    expect(await mesa({ agentId: ana, action: "claim", cardId: "T-01" }, "s-ana")).toContain(`pertenece a ${beto}`)
    expect(await mesa({ agentId: ana, action: "view" }, "hija")).toContain("sesión hija")
  })

  it("el reviewer no escribe en el scope de la card", async () => {
    const [ana] = await team([card("x")])
    await seat("s-ana", ana!, "T-00")
    await call("oficina_submit", { agentId: ana, cardId: "T-00", handoff: "h", evidence: "e" }, "s-ana")
    const rev = await ensureIndependentReviewer(office, "T-00")
    await seat("s-rev", rev, "T-00", "review")
    const verdict = await checkCall(office, { sessionId: "s-rev", isChild: true, callId: "c", paths: ["x/a.ts"] })
    expect(verdict.ok).toBe(false)
  })
})
