/** Task 6: guard neutral de host (C10, C11, C15). */
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { execFileSync } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Office } from "../src/office.js"
import { checkCall, afterCall, pendingViolations, type GuardCall } from "../src/desk/guard.js"
import type { Card, GateResult, OfficeState } from "../src/types.js"

let tmp: string
let office: Office

const card = (id: string, mayTouch: string[], state = "in_progress") =>
  ({ id, title: id, type: "implementation", state, acceptance: [], scope: { mayTouch, forbidden: [] } }) as unknown as Card

const write = async (rel: string, body = "x") => {
  const file = path.join(tmp, rel)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, body)
}

let seq = 0
const call = (sessionId: string, over: Partial<GuardCall> = {}): GuardCall => ({
  sessionId,
  isChild: sessionId !== "root",
  callId: `c${(seq += 1)}`,
  paths: [],
  ...over,
})
const ok = async (c: GuardCall) => (await checkCall(office, c)).ok
const loadCard = async (id = "T-1") =>
  (await office.loadState()).cards[id] as Card & { violations?: string[] }

async function open(mutate?: (s: OfficeState) => void) {
  await office.init()
  const state = await office.loadState("obj")
  state.cards = { "T-1": card("T-1", ["src/**"]), "T-2": card("T-2", ["docs/**"]) }
  state.order = ["T-1", "T-2"]
  const bind = (id: string, cardId: string | null, kind?: string) => {
    office.bindSession(state, id, `agent-${id}`, cardId)
    if (kind) Object.assign(state.sessions[id]!, { kind })
  }
  bind("worker", "T-1")
  bind("reviewer", "T-1", "review")
  bind("nocard", null)
  mutate?.(state)
  await office.saveState(state)
}

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "desk-guard-")))
  await write("package.json", "{}")
  await write("src/a.ts")
  await write("lib/b.ts")
  office = new Office({ cwd: tmp })
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

describe("sin oficina", () => {
  it("es no-op y no crea nada", async () => {
    expect(await ok(call("x", { paths: ["lib/b.ts"], command: "echo > lib/c" }))).toBe(true)
    expect(await afterCall(office, call("x", { command: "ls" }))).toEqual([])
    await expect(fs.stat(path.join(tmp, ".oficina"))).rejects.toThrow()
  })
})

describe("scope del worker", () => {
  beforeEach(() => open())

  it("permite dentro y niega fuera", async () => {
    expect(await ok(call("worker", { paths: ["src/a.ts"] }))).toBe(true)
    expect(await ok(call("worker", { paths: [path.join(tmp, "src", "n.ts")] }))).toBe(true)
    expect(await ok(call("worker", { paths: ["lib/b.ts"] }))).toBe(false)
    expect(await ok(call("worker", { paths: ["../fuera.ts"] }))).toBe(false)
    expect(await ok(call("worker", { command: "echo x > lib/b.ts" }))).toBe(false)
    expect(await ok(call("worker", { command: "echo x > ~/fuera.txt" }))).toBe(false)
  })

  it("resuelve rutas relativas contra el cwd de la llamada", async () => {
    expect(await ok(call("worker", { paths: ["a.ts"], cwd: path.join(tmp, "src") }))).toBe(true)
    expect(await ok(call("worker", { paths: ["b.ts"], cwd: path.join(tmp, "lib") }))).toBe(false)
  })

  it("niega un destino que empieza con una variable que no puede resolver", async () => {
    await open((s) => (s.cards["T-1"]!.scope.mayTouch = ["**"]))
    for (const command of ["echo x > $OUT/a", "echo x > $env:TEMP\\a", "echo x > %TEMP%/a", "echo x > $(pwd)/a"]) {
      expect(await ok(call("worker", { command }))).toBe(false)
    }
    expect(await ok(call("worker", { command: "OUT=src; echo x > $OUT/a" }))).toBe(true)
    expect(await ok(call("worker", { command: "ls > $null" }))).toBe(true)
  })

  it("un node -e cuenta como escritura aunque parezca solo lectura", async () => {
    const command = `node -e "console.log(require('fs').readFileSync('lib/b.ts','utf8'))"`
    expect(await ok(call("worker", { command }))).toBe(false)
  })

  it("sin card, reviewer e hija no escriben", async () => {
    for (const id of ["nocard", "reviewer", "hija"]) {
      expect(await ok(call(id, { paths: ["src/a.ts"] }))).toBe(false)
      expect(await ok(call(id, { command: "echo x > src/a.ts" }))).toBe(false)
      expect(await ok(call(id, { command: `node -e "doIt()"` }))).toBe(false)
      expect(await ok(call(id, { command: "ls src" }))).toBe(true)
      expect(await ok(call(id, { command: `node -e "console.log(require('fs').readdirSync('src/'))"` }))).toBe(false)
    }
  })

  it("F3 sin corrida abierta una hija sin asiento no queda en solo lectura", async () => {
    await open((s) => {
      for (const c of Object.values(s.cards)) c.state = "done"
    })
    expect(await ok(call("hija", { paths: ["lib/b.ts"] }))).toBe(true)
    expect(await ok(call("hija", { command: "echo x > lib/b.ts" }))).toBe(true)
    expect(await ok(call("hija", { paths: [".oficina/state.json"] }))).toBe(false)
    expect(await ok(call("reviewer", { paths: ["src/a.ts"] }))).toBe(false)
  })

  it.runIf(process.platform === "win32")("alias de Windows de archivos protegidos", async () => {
    for (const target of [
      ".oficina/artifacts/T-1/gates.md.",
      ".oficina/artifacts/T-1/gates.md ",
      ".oficina/artifacts/T-1/gates.md::$DATA",
      ".oficina/artifacts/T-1/GATES.MD",
      ".oficina./state.json",
      ".oficina /state.json",
      ".oficina/state.json::$DATA",
      ".claude./settings.json",
    ]) {
      expect([target, await ok(call("worker", { paths: [target] }))]).toEqual([target, false])
      expect([target, await ok(call("worker", { command: `echo x > "${target}"` }))]).toEqual([target, false])
    }
  })

  it("el coordinador escribe fuera de las zonas protegidas", async () => {
    expect(await ok(call("root", { paths: ["lib/b.ts"] }))).toBe(true)
  })
})

describe("estado y config protegidos", () => {
  beforeEach(() => open((s) => (s.cards["T-1"]!.scope.mayTouch = ["**"])))

  it.each([".oficina/state.json", ".OFICINA/state.json", ".oficina", ".oficina/fichas/x.md", ".oficina/artifacts/T-2/handoff.md", ".oficina/artifacts/T-1/gates.md", ".oficina/artifacts/T-1/review.md"])(
    "nadie edita %s",
    async (target) => {
      for (const id of ["root", "worker", "reviewer", "hija"]) {
        expect(await ok(call(id, { paths: [target] }))).toBe(false)
      }
      expect(await ok(call("worker", { command: `rm -rf ${target}` }))).toBe(false)
    },
  )

  it("el owner escribe sus entregas", async () => {
    expect(await ok(call("worker", { paths: [".oficina/artifacts/T-1/handoff.md"] }))).toBe(true)
    expect(await ok(call("reviewer", { paths: [".oficina/artifacts/T-1/handoff.md"] }))).toBe(false)
  })

  it.each([".claude/settings.json", ".opencode/plugins/x.js", ".Claude/settings.json", "opencode.json", ".codex/config.toml"])(
    "con corrida abierta nadie edita %s",
    async (target) => {
      expect(await ok(call("root", { paths: [target] }))).toBe(false)
      expect(await ok(call("worker", { paths: [target] }))).toBe(false)
    },
  )

  it("con la corrida cerrada la raíz sin asiento puede editar su config", async () => {
    await open((s) => {
      for (const c of Object.values(s.cards)) c.state = "done"
    })
    expect(await ok(call("root", { paths: [".claude/settings.json"] }))).toBe(true)
    expect(await ok(call("worker", { paths: [".claude/settings.json"] }))).toBe(false)
  })
})

describe("estado corrupto", () => {
  it("niega toda escritura y todo shell a cualquiera", async () => {
    await open()
    await write(".oficina/state.json", "{roto")
    for (const id of ["root", "worker", "root"]) {
      const verdict = await checkCall(office, call(id, { paths: ["src/a.ts"] }))
      expect(verdict.ok).toBe(false)
      expect(verdict.ok ? "" : verdict.reason).toMatch(/state\.json/)
      expect(await ok(call(id, { command: "python x.py" }))).toBe(false)
    }
    // sin escritura no bloquea
    expect(await ok(call("worker"))).toBe(true)
  })
})

describe("tripwire", () => {
  const run = async (sessionId: string, mutate: () => Promise<void>, command = "python gen.py") => {
    const c = call(sessionId, { command })
    expect(await ok(c)).toBe(true)
    await mutate()
    return afterCall(office, c)
  }

  beforeEach(() => open())

  it("anota lo que un intérprete escribió fuera de scope y queda pendiente hasta revertir", async () => {
    const leaked = await run("worker", async () => {
      await write("src/ok.ts")
      await write("lib/leak.ts")
    })
    expect(leaked).toEqual(["lib/leak.ts"])
    expect((await loadCard()).violations).toEqual([expect.stringContaining("lib/leak.ts")])
    expect(await pendingViolations(tmp, await loadCard())).toEqual(["lib/leak.ts"])
    await fs.rm(path.join(tmp, "lib", "leak.ts"))
    expect(await pendingViolations(tmp, await loadCard())).toEqual([])
  })

  it("un archivo modificado queda revertido cuando git lo ve igual que HEAD", async () => {
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "core.autocrlf=false", ...args], { cwd: tmp })
    git("init", "-q")
    git("add", "lib/b.ts")
    git("commit", "-qm", "base")
    await run("worker", () => write("lib/b.ts", "cambiado"))
    expect(await pendingViolations(tmp, await loadCard())).toEqual(["lib/b.ts"])
    git("checkout", "--", "lib/b.ts")
    expect(await pendingViolations(tmp, await loadCard())).toEqual([])
  })

  it("no culpa al worker por lo que toca el scope de otra card abierta ni por el motor", async () => {
    const leaked = await run("worker", async () => {
      await write("docs/other.md")
      await write(".oficina/bus/peer.jsonl")
      const state = await office.loadState()
      state.iteration += 1
      await office.saveState(state)
    })
    expect(leaked).toEqual([])
  })

  it("un state.json cambiado por shell cuenta", async () => {
    const leaked = await run("worker", async () => {
      const file = path.join(tmp, ".oficina", "state.json")
      await fs.writeFile(file, (await fs.readFile(file, "utf8")) + "\n")
    })
    expect(leaked).toEqual([".oficina/state.json"])
  })

  it("la foto sobrevive a otra instancia (hosts por hooks)", async () => {
    const c = call("worker", { command: "python gen.py" })
    expect(await ok(c)).toBe(true)
    await write("lib/leak.ts")
    expect(await afterCall(new Office({ cwd: tmp }), c)).toEqual(["lib/leak.ts"])
  })

  it.each([".claude/settings.json", ".opencode/plugins/x.js", "opencode.json", ".oficina/evidence/T-1.json"])(
    "F4 con mayTouch ** escribir %s por intérprete es violación",
    async (target) => {
      await open((s) => (s.cards["T-1"]!.scope.mayTouch = ["**"]))
      const leaked = await run("worker", async () => {
        await write("lib/normal.ts")
        await write(target)
      })
      expect(leaked).toEqual([target])
      expect(await pendingViolations(tmp, await loadCard())).toEqual([target])
    },
  )

  it("F4 con mayTouch ** un state.json cambiado por shell también cuenta", async () => {
    await open((s) => (s.cards["T-1"]!.scope.mayTouch = ["**"]))
    const leaked = await run("worker", async () => {
      const file = path.join(tmp, ".oficina", "state.json")
      await fs.writeFile(file, (await fs.readFile(file, "utf8")) + "\n")
    })
    expect(leaked).toEqual([".oficina/state.json"])
  })

  it("F5 closeCard falla hasta revertir", async () => {
    await run("worker", () => write("lib/leak.ts"))
    const state = await office.loadState()
    state.cards["T-1"]!.state = "review"
    await office.saveState(state)
    const close = async () =>
      office.closeCard(await office.loadState(), "T-1", { passed: false } as unknown as GateResult)

    const blocked = await close()
    expect(blocked.ok).toBe(false)
    expect(blocked.reason).toContain("lib/leak.ts")
    // no llega a evaluar gates: la card sigue en review
    expect((await loadCard()).state).toBe("review")

    await fs.rm(path.join(tmp, "lib", "leak.ts"))
    expect((await close()).reason).toContain("gate no aprobado")
  })

  it("también vigila a un reviewer, sin exceptuar su scope", async () => {
    expect(await run("reviewer", () => write("src/r.ts"))).toEqual(["src/r.ts"])
  })
})
