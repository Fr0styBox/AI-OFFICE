import { describe, it, expect, beforeEach, afterEach } from "vitest"
import path from "node:path"
import os from "node:os"
import fs from "node:fs/promises"
import { Office } from "../src/office.js"
import { buildTools, type OficinaTool, type ToolHooks } from "../src/tools/index.js"
import { resolveCaller } from "../src/desk/identity.js"
import { DEFAULT_LIMITS } from "../src/types.js"

let tmp: string
let office: Office
let alive: Set<string>
let tools: Record<string, OficinaTool>

const hooks: ToolHooks = {
  isChildSession: (sid) => sid.startsWith("child-"),
  sessionExists: (sid) => alive.has(sid),
}

const CARD = {
  title: "Implementar saludo",
  type: "implementation" as const,
  scope: { mayTouch: ["src/**"], forbidden: [] },
  acceptance: ["saluda"],
  gate: "npm test",
  requiredCapabilities: [],
  dependsOn: [],
}

async function call(name: string, args: Record<string, unknown>, sessionID: string, agent = "build") {
  const def = tools[name]!
  const parsed = (def.args as { parse(v: unknown): unknown }).parse(args)
  return (await def.execute(parsed as never, { directory: tmp, sessionID, agent })).output
}
const plan = (sid: string) => call("oficina_plan", { objective: "saludar", cards: [CARD] }, sid)

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "oficina-desk-id-"))
  await fs.writeFile(path.join(tmp, "package.json"), '{"name":"t"}')
  office = new Office({ cwd: tmp, limits: DEFAULT_LIMITS })
  await office.init()
  alive = new Set(["root-1", "root-2"])
  tools = buildTools(office, hooks)
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

describe("C01/C17 identidad desde la sesión", () => {
  it("hija desconocida es child, raíz desconocida es root", async () => {
    const state = await office.loadState("x")
    expect(resolveCaller(state, "s-1", true)).toEqual({ kind: "child", agentId: null, cardId: null })
    expect(resolveCaller(state, "s-1", false)).toEqual({ kind: "root", agentId: null, cardId: null })
  })

  it("un binding sin kind se lee como work y sobrevive a releer el estado", async () => {
    const state = await office.loadState("x")
    state.sessions["s-1"] = { agentId: "ana", cardId: "T-00", updatedAt: "", autoResumes: 0 }
    await office.saveState(state)
    const again = await office.loadState()
    expect(resolveCaller(again, "s-1", true)).toEqual({ kind: "work", agentId: "ana", cardId: "T-00" })
  })

  it("bindSession guarda el kind y conserva los contadores", async () => {
    const state = await office.loadState("x")
    office.bindSession(state, "s-r", "rev", "T-00", "review")
    state.sessions["s-r"]!.blocks = 2
    office.bindSession(state, "s-r", "rev", "T-00", "review")
    expect(state.sessions["s-r"]).toMatchObject({ kind: "review", blocks: 2 })
  })

  it("plan desde root sin corrida abierta fija el coordinador y persiste", async () => {
    expect(await plan("root-1")).toContain("Plan guardado")
    const state = await office.loadState()
    expect(state.coordinator?.sessionId).toBe("root-1")
    expect(resolveCaller(state, "root-1", false).kind).toBe("coordinator")
  })

  it("otra raíz no planifica ni usa herramientas de coordinador con la corrida abierta", async () => {
    await plan("root-1")
    expect(await plan("root-2")).toContain("solo coordinador")
    expect(await call("oficina_gate", { cardId: "T-00" }, "root-2")).toContain("solo coordinador")
    expect(await call("oficina_board", {}, "root-2")).toContain("T-00")
  })

  it("estado sin coordinator: la primera tool de coordinador desde root lo fija", async () => {
    await plan("root-1")
    const state = await office.loadState()
    delete state.coordinator
    await office.saveState(state)
    await call("oficina_bus_cleanup", {}, "root-2")
    expect((await office.loadState()).coordinator?.sessionId).toBe("root-2")
  })

  it("takeover: solo root, solo con halt o coordinador inexistente, queda registrado", async () => {
    await plan("root-1")
    expect(await call("oficina_stop", { action: "takeover", agentId: "x" }, "root-2")).toContain("sigue activo")
    expect(await call("oficina_stop", { action: "takeover", agentId: "x" }, "child-1")).toContain("[OFICINA]")

    alive.delete("root-1")
    await call("oficina_stop", { action: "takeover", agentId: "x" }, "root-2")
    const state = await office.loadState()
    expect(state.coordinator?.sessionId).toBe("root-2")
    expect(state.decisions.some((d) => d.decision === "takeover")).toBe(true)
  })

  it("coordinador vivo pero sin responder: halt desde otra raíz y luego takeover", async () => {
    await plan("root-1")
    await call("oficina_stop", { action: "halt", reason: "colgado", agentId: "x" }, "root-2")
    await call("oficina_stop", { action: "takeover", agentId: "x" }, "root-2")
    expect((await office.loadState()).coordinator?.sessionId).toBe("root-2")
  })

  it("el agentId inventado se sobrescribe con el de la sesión", async () => {
    await plan("root-1")
    const state = await office.loadState()
    office.bindSession(state, "child-w", "ana", "T-00")
    await office.saveState(state)
    await call("oficina_bus", { action: "send", agentId: "nobody", to: ["*"], kind: "NOTICE", subject: "T-00" }, "child-w", "general")
    const sent = await office.bus.readChannel("peer")
    expect(sent.at(-1)!.from).toBe("ana")
  })

  it("el engine no deja aprobar al coordinador ni a un asiento work", async () => {
    await plan("root-1")
    const state = await office.loadState()
    await office.deploy({ ...(await office.resolveFicha({ role: "dev", capabilities: ["x"] })).ficha, id: "rev" })
    state.cards["T-00"]!.state = "review"
    state.cards["T-00"]!.reviewer = "rev"
    office.bindSession(state, "s-w", "rev", "T-00")
    await office.saveState(state)
    for (const sid of ["root-1", "s-w"]) {
      const result = await office.submitReview(await office.loadState(), "T-00", "rev", "approved", { review: "x" }, sid)
      expect(result.ok, sid).toBe(false)
    }
  })
})
