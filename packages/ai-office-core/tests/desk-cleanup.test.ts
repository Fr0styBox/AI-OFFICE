import { describe, it, expect, beforeEach, afterEach } from "vitest"
import path from "node:path"
import os from "node:os"
import fs from "node:fs/promises"
import { Office } from "../src/office.js"
import { buildTools } from "../src/tools/index.js"
import { issueTicket } from "../src/desk/tickets.js"
import { ensureIndependentReviewer } from "../src/desk/reviewer.js"
import { pickAssist } from "../src/desk/assist.js"
import { owed } from "../src/desk/stop.js"
import { DEFAULT_LIMITS } from "../src/types.js"

let tmp: string
let office: Office

const card = (title: string) => ({
  title,
  type: "implementation" as const,
  scope: { mayTouch: ["src/**"], forbidden: [] },
  acceptance: [`${title} listo`],
  gate: "npm test",
})
const replan = async (title: string) => office.savePlan(await office.loadState(), [card(title)])
const exists = (p: string) => fs.stat(p).then(() => true, () => false)

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "oficina-desk-clean-"))
  await fs.writeFile(path.join(tmp, "package.json"), '{"name":"t"}')
  office = new Office({ cwd: tmp, limits: DEFAULT_LIMITS })
  await office.init()
  await replan("primera")
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

async function sixSessions() {
  const state = await office.loadState()
  for (let i = 0; i < 6; i++) office.bindSession(state, `s-${i}`, `a-${i}`, "T-00")
  state.reservationLedger = { "rsv-x": 2 }
  await office.saveState(state)
}

describe("H6 el bus de la corrida anterior no retiene a la nueva", () => {
  it("un pedido sin ack se archiva en history/<runId>/bus", async () => {
    await office.bus.send("peer", { from: "ana", to: ["reviewer-T-00"], kind: "HELP_REQUEST", subject: "T-00" })
    const before = await office.loadState()
    await office.halt(before, "freno")
    const after = await replan("segunda")
    expect(await owed(office, after, { agentId: "reviewer-T-00", cardId: null, kind: "review" })).toEqual([])
    const archived = path.join(office.paths.officeDir, "history", before.runId, "bus", "peer")
    expect((await fs.readdir(archived)).filter((f) => f.endsWith(".json"))).toHaveLength(1)
  })
})

describe("release libera el cupo", () => {
  it("un asiento liberado con releaseSession no cuenta como worker activo", async () => {
    const state = await office.loadState()
    office.bindSession(state, "s-1", "ana", "T-00")
    office.releaseSession(state, "s-1")
    expect(office.countActiveWorkers(state)).toBe(0)
    office.bindSession(state, "s-1", "ana", "T-00")
    expect(office.countActiveWorkers(state)).toBe(1)
  })
})

describe("H5 Claude Code: una segunda ventana no toma la coordinación", () => {
  // Ruta en variable: es otro paquete y consume el core compilado.
  const hostTools = new URL("../../ai-office-host-claudecode/src/office/tools.ts", import.meta.url).href
  const run = async (session: string, name: string, args: Record<string, unknown> = {}) => {
    const { callTool, CALLER_KEY } = await import(/* @vite-ignore */ hostTools)
    // El host solo cree al llamador que dejó recibo su hook.
    const { issueReceipt } = await import(/* @vite-ignore */ new URL("./receipt.ts", hostTools).href)
    const receipt = await issueReceipt({ tool: name, toolUseId: null, session, agent: null })
    return (await callTool(tmp, name, { ...args, [CALLER_KEY]: { session, agent: null, receipt } })).text as string
  }
  const plan = (session: string, title: string) =>
    run(session, "oficina_plan", { objective: title, cards: [{ ...card(title), requiredCapabilities: [], dependsOn: [] }] })
  const coordinator = async () => (await office.loadState()).coordinator?.sessionId

  it("con coordinador y corrida abierta exige halt y takeover, y queda registrado", async () => {
    await plan("win-a", "uno")
    expect(await coordinator()).toBe("win-a")

    expect(await run("win-b", "oficina_dispatch", { agentId: "x" })).toContain("[OFICINA]")
    expect(await run("win-b", "oficina_call", { cardId: "T-00", purpose: "review" })).toContain("[OFICINA]")
    expect(await coordinator()).toBe("win-a")

    await run("win-b", "oficina_stop", { action: "halt", reason: "tomo yo", agentId: "x" })
    expect(await coordinator()).toBe("win-a")
    await run("win-b", "oficina_stop", { action: "takeover", agentId: "x" })
    expect(await coordinator()).toBe("win-b")
    expect((await office.loadState()).decisions.map((d) => d.decision)).toContain("takeover")
  })

  it("con la corrida terminada otra ventana coordina y el relevo queda registrado", async () => {
    await plan("win-a", "uno")
    const state = await office.loadState()
    state.status = "delivered"
    await office.saveState(state)
    await plan("win-b", "dos")
    expect(await coordinator()).toBe("win-b")
    expect((await office.loadState()).decisions.map((d) => d.decision)).toContain("takeover")
  })
})

describe("C05 / M5 plan nuevo, corrida limpia", () => {
  it("con workers vivos oficina_plan se niega y pide oficina_stop", async () => {
    await sixSessions()
    await expect(replan("segunda")).rejects.toThrow("oficina_stop")
    const tool = buildTools(office).oficina_plan!
    const out = await tool.execute(
      { objective: "otra", cards: [card("segunda")] } as never,
      { directory: tmp, sessionID: "root", agent: "build" },
    )
    expect(out.output).toContain("oficina_stop")
    expect((await office.loadState()).cards["T-00"]!.title).toBe("primera")
  })

  it("sobre una corrida detenida con 6 sesiones arranca limpia con runId nuevo", async () => {
    await sixSessions()
    await issueTicket(office, { kind: "work", agentId: "a-0", cardId: "T-00", prompt: "p" })
    const before = await office.loadState()
    await office.halt(before, "freno")
    const after = await replan("segunda")
    expect(after.runId).not.toBe(before.runId)
    expect(office.countActiveWorkers(after)).toBe(0)
    expect(after.reservationLedger).toBeUndefined()
    expect(after.halt).toBeNull()
    expect(after.sessions).toEqual({})
    expect(after.tickets ?? {}).toEqual({})
    expect(after.status).toBe("running")
  })

  it("la evidencia anterior no cuenta en la nueva ni se sobrescribe: queda en history/<runId>", async () => {
    const before = await office.loadState()
    const officeDir = office.paths.officeDir
    for (const [dir, file] of [["artifacts/T-00", "handoff.md"], ["evidence", "T-00.json"], ["fichas/e-old", "ficha.md"]]) {
      await fs.mkdir(path.join(officeDir, dir!), { recursive: true })
      await fs.writeFile(path.join(officeDir, dir!, file!), "vieja")
    }
    await office.halt(before, "freno")
    await replan("primera") // misma card: aun así es otra corrida
    const archived = path.join(officeDir, "history", before.runId)
    expect(await exists(path.join(archived, "artifacts", "T-00", "handoff.md"))).toBe(true)
    expect(await exists(path.join(archived, "evidence", "T-00.json"))).toBe(true)
    expect(await exists(path.join(archived, "fichas", "e-old", "ficha.md"))).toBe(true)
    expect(await exists(path.join(officeDir, "evidence", "T-00.json"))).toBe(false)
    expect(await exists(path.join(officeDir, "artifacts"))).toBe(true)
  })

  it("corrida a medias sin workers: replanificar conserva el runId", async () => {
    const before = await office.loadState()
    expect((await replan("primera")).runId).toBe(before.runId)
  })
})

describe("M3 reentrega en review", () => {
  it("actualiza handoff y evidencia, borra la aprobación y sigue en review", async () => {
    const { ficha } = await office.resolveFicha({ role: "dev", capabilities: ["x"] })
    await office.deploy({ ...ficha, id: "ana" })
    let state = await office.loadState()
    state.cards["T-00"]!.owner = "ana"
    await office.saveState(state)
    await office.claimCard(state, "ana", "T-00", "s-ana")
    expect((await office.submitWork(state, "T-00", "ana", { handoff: "v1", evidence: "e1" }, "s-ana")).ok).toBe(true)
    state = await office.loadState()
    state.cards["T-00"]!.approval = { by: "rev", at: "" }
    await office.saveState(state)

    const again = await office.submitWork(state, "T-00", "ana", { handoff: "v2", evidence: "e2" }, "s-ana")
    expect(again.ok, again.reason).toBe(true)
    const dir = path.join(office.paths.artifactsDir, "T-00")
    expect(await fs.readFile(path.join(dir, "handoff.md"), "utf8")).toBe("v2")
    expect(await fs.readFile(path.join(dir, "evidence.md"), "utf8")).toBe("e2")
    const card = (await office.loadState()).cards["T-00"]!
    expect(card.state).toBe("review")
    expect(card.approval).toBeUndefined()
  })
})

describe("C05 sentar un worker reclama su card", () => {
  it("tras arrancar la sesión la card está in_progress", async () => {
    const spawning = new Office({ cwd: tmp, limits: DEFAULT_LIMITS, spawner: async () => "child-1" })
    await spawning.init()
    await spawning.deploy({ ...(await spawning.resolveFicha({ role: "dev", capabilities: ["x"] })).ficha, id: "ana" })
    const state = await spawning.loadState()
    state.cards["T-00"]!.owner = "ana"
    await spawning.saveState(state)
    await spawning.spawnAgent("root", "oficina-ana", "p", "d", { agentId: "ana", cardId: "T-00" })
    expect((await spawning.loadState()).cards["T-00"]!.state).toBe("in_progress")
  })
})

describe("C12/C13 lo que retiene y a quién ayudar", () => {
  it("el worker que no entregó debe; el que entregó va a la card compañera", async () => {
    await office.savePlan(await office.loadState(), [card("primera"), card("segunda")])
    const state = await office.loadState()
    Object.assign(state.cards["T-00"]!, { owner: "ana", state: "review", approval: { by: "rev", at: "" } })
    Object.assign(state.cards["T-01"]!, { owner: "beto", state: "in_progress" })
    state.maxParallelAgents = 3
    office.bindSession(state, "s-a", "ana", "T-00")
    office.bindSession(state, "s-b", "beto", "T-01")
    expect(await owed(office, state, state.sessions["s-b"]!)).toHaveLength(1)
    expect(await owed(office, state, state.sessions["s-a"]!)).toEqual([])
    expect((await pickAssist(office, state, state.sessions["s-a"]!))?.card.id).toBe("T-01")
  })
})

describe("C07 reviewer independiente", () => {
  it("nunca es el owner ni el coordinador", async () => {
    await office.deploy({ ...(await office.resolveFicha({ role: "c", capabilities: ["x"], canDelegate: true })).ficha, id: "build", canDelegate: true })
    const state = await office.loadState()
    state.cards["T-00"]!.owner = "ana"
    state.cards["T-00"]!.reviewer = "build"
    await office.saveState(state)
    expect(await ensureIndependentReviewer(office, "T-00")).toBe("reviewer-T-00")
    expect((await office.loadState()).cards["T-00"]!.reviewer).toBe("reviewer-T-00")
  })
})
