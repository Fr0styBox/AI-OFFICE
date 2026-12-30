/**
 * Regresiones del motor: capabilities de host, review/cierre, slots, locks,
 * re-plan, estado corrupto, guard de shell, tripwire y gates.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { execFileSync } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { Office } from "../src/office.js"
import { buildTools } from "../src/tools/index.js"
import { detectTooling, runTechnicalGates, testsActuallyRan } from "../src/gates.js"
import { analyzeShellCommand } from "../src/sandbox.js"
import { Tripwire } from "../src/tripwire.js"
import { writeJsonAtomic } from "../src/fsx.js"
import { hasCapability, NotImplementedError, type HostAdapter } from "../src/host/HostAdapter.js"
import { createScopeGuardHook } from "../src/hooks/scopeGuard.js"
import { createSessionIdleHook } from "../src/hooks/sessionIdle.js"
import { StateCorruptionError } from "../src/types.js"
import { resolveProjectRoot } from "../src/index.js"

let dir: string
let office: Office

const CARD = {
  title: "fix",
  type: "bugfix",
  requiredCapabilities: ["javascript"],
  scope: { mayTouch: ["a.js"], forbidden: [] },
  acceptance: ["a works"],
  gate: "npm test",
  dependsOn: [],
}

const passingRunner = async () => ({ code: 0, stdout: "3 passed", stderr: "" })

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "aio-bugs-"))
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "p", scripts: { test: "node t.js" } }))
  office = new Office({ cwd: dir, catalog: [], runner: passingRunner })
  await office.init()
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

async function call(name: string, args: unknown, sessionID: string, agent = "build", off = office) {
  const tool = buildTools(off)[name]!
  const parsed = (tool as unknown as { args: { parse(a: unknown): never } }).args.parse(args)
  return tool.execute(parsed, { directory: off.paths.projectRoot, sessionID, agent, messageID: "m" } as never) as Promise<{
    title: string
    output: string
  }>
}

/** Plan de una card con owner `worker` y reviewer `build`. */
async function planned(): Promise<void> {
  await call("oficina_plan", { objective: "o", mode: "lite", cards: [CARD] }, "coord")
  const state = await office.loadState()
  const roster = await office.loadRoster(state.runId)
  const base = Object.values(roster.agents)[0]!
  roster.agents.worker = { ...base, id: "worker", role: "dev", canDelegate: false }
  await office.saveRoster(roster)
  state.cards["T-00"]!.owner = "worker"
  state.cards["T-00"]!.reviewer = "build"
  await office.saveState(state)
}

async function submitted(): Promise<void> {
  await planned()
  await office.claimCard(await office.loadState(), "worker", "T-00", "ses-worker")
  await office.submitWork(await office.loadState(), "T-00", "worker", { handoff: "h", evidence: "e" }, "ses-worker")
  await seatReviewer()
}

/** C02/C07: solo una sesión sentada como reviewer registra veredictos. */
async function seatReviewer(): Promise<void> {
  await fs.writeFile(path.join(dir, "a.test.js"), "test('a works', () => {})\n")
  const state = await office.loadState()
  office.bindSession(state, "ses-rev", "build", "T-00", "review")
  await office.saveState(state)
}

const review = (verdict = "approved", session = "ses-rev", agentId = "build") =>
  call("oficina_review", { agentId, cardId: "T-00", verdict, reason: "ok", review: "r" }, session)

async function addEvidence(): Promise<void> {
  await call("oficina_evidence", { action: "add", cardId: "T-00", agentId: "worker", kind: "test", ref: "a.test.js", requirementIndex: 0 }, "ses-worker", "general")
}

const gate = () => call("oficina_gate", { cardId: "T-00" }, "coord")
const card = async () => (await office.loadState()).cards["T-00"]!

describe("capabilities de host sin `static capabilities`", () => {
  class PlainAdapter {
    async initialize() {}
    async shutdown() {}
    async createSession() {
      return { id: "s1" }
    }
  }

  it("deriva la capability de los métodos implementados", async () => {
    office.setHost(new PlainAdapter() as unknown as HostAdapter)
    await expect(office.hostCreateSession({ title: "t", cwd: dir })).resolves.toMatchObject({ id: "s1" })
    await expect(office.hostPromptSession("s1", "p")).rejects.toThrow(NotImplementedError)
  })

  it("respeta la declaración estática cuando existe", () => {
    class Declared extends PlainAdapter {
      static capabilities = { canCreateSession: false }
    }
    expect(hasCapability(new Declared() as unknown as HostAdapter, "canCreateSession")).toBe(false)
  })
})

describe("review", () => {
  it("una sesión sin binding no revisa; la sentada como reviewer sí", async () => {
    await submitted()
    expect((await review("approved", "ses-coord")).title).toBe("No autorizado")
    const res = await review()
    expect(res.title).toBe("T-00: approved")
    expect((await office.loadState()).sessions["ses-coord"]).toBeUndefined()
  })

  it("rechaza la sesión de otro agente con un mensaje accionable", async () => {
    await submitted()
    const res = await review("approved", "ses-worker")
    expect(res.title).toBe("No autorizado")
    expect(res.output).toContain("sos worker")
    expect(res.output).toContain("solo reviewer")
  })

  it("solo revisa cards en review", async () => {
    await planned()
    await seatReviewer()
    const res = await review()
    expect(res.title).toBe("Review inválido")
    expect(res.output).toContain("oficina_submit")
    expect((await card()).result).toBeNull()
  })

  it("si la card no tiene reviewer, lo asume un agente del roster que no sea el owner", async () => {
    await submitted()
    const state = await office.loadState()
    state.cards["T-00"]!.reviewer = null
    await office.saveState(state)
    expect((await review()).title).toBe("T-00: approved")
    expect((await card()).reviewer).toBe("build")
  })
})

describe("cierre", () => {
  it("no cierra sin review aprobado y la card queda en review", async () => {
    await submitted()
    await addEvidence()
    const res = await gate()
    expect(res.output).toContain("oficina_review")
    expect((await card()).state).toBe("review")
  })

  it("cierra con review aprobado", async () => {
    await submitted()
    await addEvidence()
    await review()
    await gate()
    expect((await card()).state).toBe("done")
  })

  it("re-entregar invalida el review anterior", async () => {
    await submitted()
    await review()
    const state = await office.loadState()
    state.cards["T-00"]!.state = "rework"
    await office.saveState(state)
    await office.submitWork(await office.loadState(), "T-00", "worker", { handoff: "h2" }, "ses-worker")
    await addEvidence()
    await gate()
    expect((await card()).state).toBe("review")
  })

  it("un gate fallido explica el motivo sin error de invariante", async () => {
    await submitted()
    const res = await gate()
    expect(res.output).toContain("gate no aprobado")
    expect(res.output).not.toContain("Invariante")
    expect((await card()).state).toBe("rework")
  })

  it("un gate en verde sobre una card en rework no lanza ni suelta el lease", async () => {
    await submitted()
    const state = await office.loadState()
    state.cards["T-00"]!.state = "rework"
    await office.saveState(state)
    await addEvidence()
    const res = await gate()
    expect(res.output).toContain("oficina_submit")
    expect((await card()).state).toBe("rework")
    expect(await office.leases.holder("T-00")).toBe("worker")
  })

  it("libera el slot del worker cuando la card cierra, sin quitarle el scope", async () => {
    await submitted()
    await addEvidence()
    await review()
    await gate()
    const state = await office.loadState()
    expect(office.countActiveWorkers(state)).toBe(0)
    expect(state.sessions["ses-worker"]?.cardId).toBe("T-00")
  })
})

describe("auto-continuación", () => {
  async function idle(sessionID: string): Promise<string[]> {
    const sent: string[] = []
    const hook = createSessionIdleHook(office, { sendPrompt: async (id) => void sent.push(id) })
    await hook({ event: { type: "session.idle", properties: { sessionID } } })
    return sent
  }

  it("no empuja a un worker: solo al coordinador", async () => {
    await planned()
    await office.claimCard(await office.loadState(), "worker", "T-00", "ses-worker")
    expect(await idle("ses-worker")).toEqual([])
    expect(await idle("ses-coord")).toEqual(["ses-coord"])
  })

  it("sigue empujando al coordinador aunque haya tomado una card", async () => {
    await planned()
    const state = await office.loadState()
    office.bindSession(state, "ses-lite", "build", "T-00")
    await office.saveState(state)
    expect(await idle("ses-lite")).toEqual(["ses-lite"])
  })
})

describe("escrituras de state.json bajo lock", () => {
  it("escalar en paralelo con una entrega no pierde ninguna escritura", async () => {
    await planned()
    await office.claimCard(await office.loadState(), "worker", "T-00", "w")
    const snapshot = await office.loadState()
    await Promise.all([
      office.submitWork(snapshot, "T-00", "worker", { handoff: "h" }, "w"),
      call("oficina_escalate", { agentId: "build", cardId: "T-00", cause: "c", options: [{ label: "a", tradeoff: "b" }, { label: "c", tradeoff: "d" }], recommendation: "a" }, "coord"),
    ])
    const final = await office.loadState()
    expect(final.escalations).toHaveLength(1)
    expect(final.cards["T-00"]!.state).toBe("escalated")
  })
})

describe("un segundo plan en el mismo proyecto", () => {
  async function delivered() {
    await submitted()
    await addEvidence()
    await review()
    await gate()
    expect((await office.loadState()).status).toBe("delivered")
  }

  it("no hereda evidencia, artefactos ni lease, y vuelve a running", async () => {
    await delivered()
    await call("oficina_plan", { objective: "other", mode: "lite", cards: [{ ...CARD, title: "distinta", acceptance: ["otra cosa"] }] }, "coord")
    const state = await office.loadState()
    expect(state.status).toBe("running")
    expect(state.objective).toBe("other")
    expect((await office.evidence.canClose(state.cards["T-00"]!)).ok).toBe(false)
    expect(await office.leases.holder("T-00")).toBeUndefined()
    await expect(fs.stat(path.join(office.paths.artifactsDir, "T-00", "review.md"))).rejects.toThrow()
  })

  it("tampoco hereda evidencia aunque la card se llame igual", async () => {
    await delivered()
    await call("oficina_plan", { objective: "o", mode: "lite", cards: [CARD] }, "coord")
    const state = await office.loadState()
    expect((await office.evidence.canClose(state.cards["T-00"]!)).ok).toBe(false)
  })
})

describe("estado corrupto", () => {
  it("sigue fallando en las cargas siguientes en vez de crear una corrida vacía", async () => {
    await planned()
    await fs.writeFile(office.paths.statePath, '{"version":2,')
    await expect(office.loadState()).rejects.toThrow(StateCorruptionError)
    await expect(office.loadState()).rejects.toThrow(StateCorruptionError)
  })
})

describe("guard de shell y comillas", () => {
  const redirects = (cmd: string) => analyzeShellCommand(cmd).filter((c) => c.op === "redirect").map((c) => c.target)

  it("no toma `>` entre comillas como redirección", () => {
    expect(redirects(`node -e "if (a > b) process.exit(1)"`)).toEqual([])
    expect(redirects(`grep "<div>" index.html`)).toEqual([])
    expect(redirects(`git commit -m 'map a > b'`)).toEqual([])
  })

  it("sigue viendo las redirecciones reales", () => {
    expect(redirects(`echo "a > b" > out.txt`)).toEqual(["out.txt"])
    expect(redirects(`bash -c "echo x > evil.txt"`)).toHaveLength(1)
    expect(redirects(`echo "$(date > evil.txt)"`).length).toBeGreaterThan(0)
  })
})

describe("tripwire", () => {
  it("ignora lo que escribió el propio motor y ve lo que escribió otro", async () => {
    const tripwire = new Tripwire(office.paths.projectRoot)
    await tripwire.arm("c1", ["a.js"])
    await writeJsonAtomic(office.paths.statePath, { version: 2 })
    await office.leases.acquire("T-00", "worker")
    expect((await tripwire.check("c1", ["a.js"])).changes).toEqual([])

    await tripwire.arm("c2", ["a.js"])
    await fs.writeFile(office.paths.statePath, "{}")
    expect((await tripwire.check("c2", ["a.js"])).changes.map((c) => c.path)).toContain(".oficina/state.json")
  })
})

describe("gates", () => {
  const ran = (output: string) => testsActuallyRan([{ phase: "test", outcome: "pass", command: "npm run test", output } as never])

  it.each([
    ["mocha", "  3 passing (10ms)"],
    ["header npm y 5 tests", "> app@1.0.0 test\n> vitest run\n\n Tests  5 passed (5)"],
    ["cargo multi-bloque", "running 0 tests\n\nrunning 3 tests\ntest result: ok. 3 passed"],
    ["vitest con color", "\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[32m4 passed\u001b[39m\u001b[22m (4)"],
  ])("cuenta: %s", (_, output) => {
    expect(ran(output)).toBe(true)
  })

  it.each([
    ["header npm sin tests", "> app@1.0.1 test\n> echo nothing\n\nnothing"],
    ["assert pelado", "> test\n> node test.js\n\ncheckout ok"],
    ["cargo todo en cero", "running 0 tests\n\ntest result: ok. 0 passed; 0 failed"],
  ])("no cuenta: %s", (_, output) => {
    expect(ran(output)).toBe(false)
  })

  it("un script de asserts sin contador recibe una instrucción concreta", async () => {
    const results = await runTechnicalGates(dir, await detectTooling(dir), async () => ({ code: 0, stdout: "ok", stderr: "" }))
    const test = results.find((r) => r.phase === "test")!
    expect(test.outcome).toBe("not_run")
    expect(test.reason).toContain("1 passed")
  })

  it("el diff de un repo sin commits es N/A y no FAIL", async () => {
    execFileSync("git", ["init", "-q"], { cwd: dir })
    const tooling = { ...(await detectTooling(dir)), hasTest: false }
    const diff = (await runTechnicalGates(dir, tooling)).find((r) => r.phase === "diff")!
    expect(diff.outcome).toBe("na")
    expect(diff.reason).toContain("commit")
  })

  it("redetecta el tooling en cada gate", async () => {
    await planned()
    await office.runGates(await office.loadState(), "T-00")
    await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "p", scripts: { test: "t", lint: "l" } }))
    const result = await office.runGates(await office.loadState(), "T-00")
    expect(result.technical.find((r) => r.phase === "lint")!.outcome).toBe("pass")
  })
})

describe("id del coordinador", () => {
  it("oficina_plan lo imprime", async () => {
    const res = await call("oficina_plan", { objective: "o", mode: "lite", cards: [CARD] }, "coord")
    expect(res.output).toContain("agentId del coordinador: `build`")
  })

  it.each(["commander", "integrator"])("el alias %s cae al agente del host que puede delegar", async (alias) => {
    await call("oficina_plan", { objective: "o", mode: "lite", cards: [CARD] }, "coord")
    const res = await call("oficina_dispatch", { agentId: alias, spawn: false }, "coord")
    expect(res.title).not.toBe("No autorizado")
  })
})

describe("proyecto sin .oficina/", () => {
  let bare: string
  beforeEach(async () => {
    bare = await fs.mkdtemp(path.join(os.tmpdir(), "aio-bare-"))
    await fs.writeFile(path.join(bare, "package.json"), "{}")
  })
  afterEach(async () => {
    await fs.rm(bare, { recursive: true, force: true, maxRetries: 5 })
  })

  it("el guard de scope no crea la oficina", async () => {
    const hook = createScopeGuardHook(new Office({ cwd: bare, catalog: [] }))
    await hook({ tool: "write", sessionID: "s", callID: "c" }, { args: { filePath: path.join(bare, "x.js") } })
    await expect(fs.stat(path.join(bare, ".oficina"))).rejects.toThrow()
  })

  it("las tools funcionan sin init() previo", async () => {
    const off = new Office({ cwd: bare, catalog: [] })
    await call("oficina_plan", { objective: "o", mode: "lite", cards: [CARD] }, "coord", "build", off)
    const res = await call("oficina_gate", { cardId: "T-00" }, "coord", "build", new Office({ cwd: off.paths.projectRoot, catalog: [] }))
    expect(res.title).toContain("T-00")
  })
})

describe("spawn por host adapter", () => {
  function host(status: "idle" | "failed", seen: Array<string | undefined>) {
    return {
      async initialize() {},
      async shutdown() {},
      getModel: () => ({ provider: "p", model: "m" }),
      async spawnSubagent() {
        return { sessionId: "child-1" }
      },
      async promptSession() {
        seen.push((await office.loadState()).sessions["child-1"]?.agentId)
        return { text: "", status }
      },
    } as unknown as HostAdapter
  }

  it("bindea la sesión antes de mandar el prompt", async () => {
    await planned()
    const seen: Array<string | undefined> = []
    office.setHost(host("idle", seen))
    expect(await office.spawnAgent("s", "w", "p", "d", { agentId: "worker", cardId: "T-00" })).toBe("child-1")
    expect(seen).toEqual(["worker"])
  })

  it("un resultado `failed` es un spawn fallido y no deja binding ni lease", async () => {
    await planned()
    office.setHost(host("failed", []))
    expect(await office.spawnAgent("s", "w", "p", "d", { agentId: "worker", cardId: "T-00" })).toBe(false)
    expect((await office.loadState()).sessions["child-1"]).toBeUndefined()
    expect(await office.leases.holder("T-00")).toBeUndefined()
  })
})

it("el paquete exporta resolveProjectRoot", async () => {
  expect(await resolveProjectRoot(dir)).toBe(path.resolve(dir))
})
