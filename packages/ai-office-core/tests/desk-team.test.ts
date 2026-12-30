/** M1, M2 y Tasks 4/7: rol explícito, hallazgos en rework, asientos y ayuda. */
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import path from "node:path"
import os from "node:os"
import fs from "node:fs/promises"
import { Office } from "../src/office.js"
import { buildTools, type OficinaTool, type ToolHooks } from "../src/tools/index.js"
import { dispatchOffice } from "../src/dispatch.js"
import { pickAssist } from "../src/desk/assist.js"
import { issueTicket, joinTicket } from "../src/desk/tickets.js"
import { ensureIndependentReviewer } from "../src/desk/reviewer.js"
import { routeCard } from "../src/router.js"
import { DEFAULT_LIMITS, type Card } from "../src/types.js"

let tmp: string
let office: Office
const hooks: ToolHooks = { isChildSession: (sid) => sid !== "root" }

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "oficina-team-"))
  await fs.writeFile(path.join(tmp, "package.json"), '{"name":"t"}')
  office = new Office({ cwd: tmp, limits: DEFAULT_LIMITS })
  await office.init()
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

const card = (title: string, extra: Record<string, unknown> = {}) => ({
  title,
  type: "implementation" as const,
  scope: { mayTouch: [`${title}/**`], forbidden: [] },
  acceptance: ["a", "b"],
  gate: "npm test",
  requiredCapabilities: [],
  dependsOn: [],
  ...extra,
})

async function call(tools: Record<string, OficinaTool>, name: string, args: Record<string, unknown>, sessionID: string) {
  const def = tools[name]!
  const parsed = (def.args as { parse(v: unknown): unknown }).parse(args)
  return (await def.execute(parsed as never, { directory: tmp, sessionID, agent: "build" })).output
}

/** Plan + despacho; devuelve los owners en orden de card. */
async function team(tools: Record<string, OficinaTool>, titles: string[], cap: number): Promise<string[]> {
  await call(tools, "oficina_plan", {
    objective: "o",
    maxParallelAgents: cap,
    cards: titles.map((t) => card(t, { role: `${t}-engineer` })),
  }, "root")
  const state = await office.loadState()
  await dispatchOffice(office, state, {
    projectRoot: tmp, catalog: [], objective: "o", maxAgents: cap,
    maxComplements: 0, minCoverage: 0.3, existing: [],
  })
  const after = await office.loadState()
  return after.order.map((id) => after.cards[id]!.owner!)
}

async function seat(sessionId: string, agentId: string, cardId: string, kind: "work" | "review" = "work") {
  const ticket = await issueTicket(office, { kind, agentId, cardId, prompt: "p" })
  await joinTicket(office, sessionId, ticket.id)
}

describe("M1 rol explícito", () => {
  it("oficina_plan lo guarda y el despacho lo respeta", async () => {
    const tools = buildTools(office, hooks)
    await call(tools, "oficina_plan", {
      objective: "o",
      cards: [card("x", { role: "Multi-Agent Systems Architect", requiredCapabilities: ["spatial", "data"] })],
    }, "root")
    const state = await office.loadState()
    expect(state.cards["T-00"]!.role).toBe("multi-agent-systems-architect")
    await dispatchOffice(office, state, {
      projectRoot: tmp, catalog: [], objective: "o", maxAgents: 2,
      maxComplements: 2, minCoverage: 0.3, existing: [],
    })
    const after = await office.loadState()
    const roster = await office.loadRoster(after.runId)
    expect(roster.agents[after.cards["T-00"]!.owner!]!.role).toBe("multi-agent-systems-architect")
  })

  it("el router no asigna a otro rol una card con rol explícito", async () => {
    const [owner] = await team(buildTools(office, hooks), ["x"], 2)
    const state = await office.loadState()
    const roster = await office.loadRoster(state.runId)
    roster.agents[owner!]!.currentCard = null
    const wanted = { ...state.cards["T-00"]!, role: "otro-rol" } as Card
    expect(routeCard(wanted, roster).owner).toBeNull()
  })
})

describe("C03/C05/C07 asiento y reviewer", () => {
  it("sentar un worker con ticket deja su card in_progress", async () => {
    const [ana] = await team(buildTools(office, hooks), ["x"], 2)
    await seat("s-ana", ana!, "T-00")
    expect((await office.loadState()).cards["T-00"]!.state).toBe("in_progress")
  })

  it("un reviewer nunca sale como owner y el reviewer nunca es quien coordina", async () => {
    await team(buildTools(office, hooks), ["x"], 2)
    const id = await ensureIndependentReviewer(office, "T-00")
    const state = await office.loadState()
    const roster = await office.loadRoster(state.runId)
    roster.agents[id]!.currentCard = null
    const free = { ...state.cards["T-00"]!, owner: null, role: undefined } as Card
    const only = { ...roster, agents: { [id]: roster.agents[id]! } }
    expect(routeCard(free, only).owner).toBeNull()
    const boss = Object.values(roster.agents).find((a) => a.canDelegate)!
    const mine = { ...roster, agents: { [boss.id]: boss } }
    expect(routeCard(free, mine).reviewer).toBeNull()
  })

  it("quien coordina no queda como owner: dos cards no comparten agente", async () => {
    const tools = buildTools(office, hooks)
    await call(tools, "oficina_plan", { objective: "o", cards: [card("x"), card("y")] }, "root")
    const state = await office.loadState()
    const roster = await office.loadRoster(state.runId)
    for (const id of state.order) {
      const owner = state.cards[id]!.owner
      expect(owner ? roster.agents[owner]!.canDelegate : false).toBe(false)
    }
  })
})

describe("M2 hallazgos en rework", () => {
  it("el rechazo entrega los hallazgos al owner y quedan en disco", async () => {
    const tools = buildTools(office, hooks)
    const [ana] = await team(tools, ["x"], 3)
    await seat("s-ana", ana!, "T-00")
    await call(tools, "oficina_submit", { agentId: ana, cardId: "T-00", handoff: "h", evidence: "e" }, "s-ana")
    const rev = await ensureIndependentReviewer(office, "T-00")
    await seat("s-rev", rev, "T-00", "review")
    await call(tools, "oficina_review", {
      agentId: rev, cardId: "T-00", verdict: "rejected", reason: "falla el borde", review: "src/a.ts:7 sin null check",
    }, "s-rev")

    const inbox = await call(tools, "oficina_bus", { action: "receive", agentId: ana }, "s-ana")
    expect(inbox).toContain("src/a.ts:7 sin null check")
    const file = path.join(tmp, ".oficina", "artifacts", "T-00", "findings-1.md")
    expect(await fs.readFile(file, "utf8")).toContain("src/a.ts:7 sin null check")
    const again = await call(tools, "oficina_assign", { agentId: ana, cardId: "T-00" }, "s-ana")
    expect(again).toContain("src/a.ts:7 sin null check")
  })
})

describe("C13 ayuda al terminar", () => {
  const submit = (tools: Record<string, OficinaTool>, agentId: string) =>
    call(tools, "oficina_submit", { agentId, cardId: "T-00", handoff: "h", evidence: "e" }, "s-ana")

  async function two(tools: Record<string, OficinaTool>, cap: number) {
    const [ana, beto] = await team(tools, ["x", "y"], cap)
    await seat("s-ana", ana!, "T-00")
    await seat("s-beto", beto!, "T-01")
    return { ana: ana!, beto: beto! }
  }

  it("oficina_submit devuelve la orden y avisa al owner, una sola vez", async () => {
    const tools = buildTools(office, hooks)
    const { ana, beto } = await two(tools, 4)
    expect(await submit(tools, ana)).toContain(`Help ${beto}`)
    expect((await office.bus.receive(beto, ["peer"])).some((m) => m.kind === "HELP_ACCEPT")).toBe(true)
    expect(await submit(tools, ana)).not.toContain(`Help ${beto}`)
  })

  it("con hostAssists el core no hace nada en submit", async () => {
    const tools = buildTools(office, { ...hooks, hostAssists: true })
    const { ana, beto } = await two(tools, 4)
    expect(await submit(tools, ana)).not.toContain(`Help ${beto}`)
    const state = await office.loadState()
    expect(await pickAssist(office, state, state.sessions["s-ana"]!)).toBeDefined()
  })

  it("con el cupo lleno no retiene el slot que necesita el reviewer", async () => {
    const tools = buildTools(office, hooks)
    const { ana } = await two(tools, 2)
    expect(await submit(tools, ana)).not.toContain("Help ")
  })

  it("quien entregó libera el cupo y conserva bus, sin poder escribir ni reclamar", async () => {
    const tools = buildTools(office, hooks)
    const { ana, beto } = await two(tools, 2)
    await submit(tools, ana)
    await office.runUnderLock(async (state) => {
      office.retireSeat(state, "s-ana")
      office.retireSeat(state, "s-beto") // sin entregar: se libera del todo
      await office.saveState(state)
    })
    const state = await office.loadState()
    expect(state.sessions["s-beto"]).toBeUndefined()
    expect(state.sessions["s-ana"]).toMatchObject({ kind: "help", released: true })
    expect(office.countActiveWorkers(state)).toBe(0)
    const sent = await call(tools, "oficina_bus", { action: "send", agentId: ana, to: [beto], kind: "ANSWER" }, "s-ana")
    expect(sent).toContain("Publicado")
    expect(await call(tools, "oficina_assign", { agentId: ana }, "s-ana")).toContain("solo worker")
  })
})

describe("C04 respuesta sin destinatario", () => {
  it.each(["oficina_mesa", "oficina_next"])("%s: vuelve a quien preguntó", async (tool) => {
    const tools = buildTools(office, hooks)
    const [ana, beto] = await team(tools, ["x", "y"], 4)
    await seat("s-ana", ana!, "T-00")
    await seat("s-beto", beto!, "T-01")
    const asked = await office.bus.requestHelp({ from: ana!, to: [beto!], cardId: "T-00", need: "n", whyMe: "w" })
    const action = tool === "oficina_mesa" ? "respond" : "HELP_RESPOND"
    await call(tools, tool, { agentId: beto, action, messageId: asked.id, kind: "HELP_ACCEPT", body: "va" }, "s-beto")
    const inbox = await office.bus.receive(ana!, ["peer"])
    expect(inbox.some((m) => m.inReplyTo === asked.id && m.to.includes(ana!))).toBe(true)
  })
})
