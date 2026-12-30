/** Pedidos de core de Claude Code (02: D3 y analizador/tripwire). */
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import path from "node:path"
import os from "node:os"
import fs from "node:fs/promises"
import { Office } from "../src/office.js"
import { checkCall, afterCall, type GuardCall } from "../src/desk/guard.js"
import { detectTooling, runTechnicalGates, type CommandRunner } from "../src/gates.js"
import { buildTools } from "../src/tools/index.js"
import type { Card } from "../src/types.js"

let tmp: string
let office: Office

const write = async (rel: string, body = "x") => {
  const file = path.join(tmp, rel)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, body)
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "oficina-cc-req-"))
  await write("package.json", '{"name":"t"}')
  office = new Office({ cwd: tmp })
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

async function seated() {
  await office.init()
  const state = await office.loadState("obj")
  const card = { id: "T-1", title: "t", type: "implementation", state: "in_progress", acceptance: [], scope: { mayTouch: ["src/**"], forbidden: [] } }
  state.cards = { "T-1": card as unknown as Card }
  state.order = ["T-1"]
  state.sessions = { worker: { agentId: "ana", cardId: "T-1", updatedAt: "", autoResumes: 0 } }
  await office.saveState(state)
}

async function run(command: string, mutate: () => Promise<void>) {
  const call: GuardCall = { sessionId: "worker", isChild: true, callId: "c1", paths: [], command }
  expect((await checkCall(office, call)).ok).toBe(true)
  await mutate()
  return afterCall(office, call)
}

/** Un host de hooks: el motor vive en otro proceso y no reconoce el archivo como suyo. */
const rewriteState = async () => {
  const file = path.join(tmp, ".oficina", "state.json")
  await fs.writeFile(file, (await fs.readFile(file, "utf8")) + " \n")
}

describe("afterCall", () => {
  it("informa que un intérprete con archivo reescribió state.json", async () => {
    await seated()
    await rewriteState() // lo que hay en disco ya no es la escritura de este proceso
    expect(await run("node evil.js", rewriteState)).toContain(".oficina/state.json")
  })

  it("npm test no se acusa de un cambio de estado hecho por otro proceso", async () => {
    await seated()
    await rewriteState()
    expect(await run("npm test", rewriteState)).toEqual([])
  })

  it("avisa cuando la foto salió truncada", async () => {
    await seated()
    for (let dir = 0; dir < 41; dir++) {
      await fs.mkdir(path.join(tmp, "data", String(dir)), { recursive: true })
      await Promise.all(Array.from({ length: 100 }, (_, i) => fs.writeFile(path.join(tmp, "data", String(dir), `${i}`), "")))
    }
    const out = await run("node x.js", async () => {})
    expect(out.join("\n")).toMatch(/truncad/)
  }, 120_000)
})

describe("gates", () => {
  const failing: CommandRunner = async () => ({ code: 1, stdout: "", stderr: "boom" })

  it("un script con turbo sin turbo.json nombra el archivo", async () => {
    await write("package.json", '{"name":"t","scripts":{"build":"turbo run build"}}')
    const phases = await runTechnicalGates(tmp, await detectTooling(tmp), failing)
    const build = phases.find((p) => p.phase === "build")!
    expect(build.outcome).toBe("fail")
    expect(build.detail).toContain("turbo.json")
  })

  it("oficina_plan acepta root y rechaza uno fuera del proyecto", async () => {
    await write("app/package.json", '{"name":"app"}')
    const tools = buildTools(office, {})
    const plan = async (root: string) => {
      const def = tools.oficina_plan!
      const card = { title: "t", type: "implementation", scope: { mayTouch: ["app/**"], forbidden: [] }, acceptance: ["a"], gate: "g", requiredCapabilities: [], dependsOn: [] }
      const args = (def.args as { parse(v: unknown): unknown }).parse({ objective: "o", root, cards: [card] })
      return (await def.execute(args as never, { directory: tmp, sessionID: "root", agent: "build" })).output
    }
    expect(await plan("../fuera")).toContain("root")
    expect((await office.loadState()).order).toEqual([])
    await plan("app")
    expect((await office.loadState()).gateRoot).toBe("app")
  })
})
