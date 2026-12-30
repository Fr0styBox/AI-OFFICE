import { describe, it, expect, beforeEach, afterEach } from "vitest"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  consolidate,
  detectTooling,
  isCodeFreeCard,
  runTechnicalGates,
  CODE_FREE_REASON,
  NO_EXECUTABLE_PHASE_REASON,
  type CommandRunner,
} from "../src/gates.js"
import { recordFailure } from "../src/circuitBreaker.js"
import { Office } from "../src/office.js"
import { evidenceFromArtifact } from "../src/evidence.js"
import { DEFAULT_LIMITS, type Card, type CardType } from "../src/types.js"

let tmp: string
let ran: string[]

const runner: CommandRunner = async (command, args) => {
  ran.push(`${command} ${args.join(" ")}`)
  return args.includes("build") ? { code: 1, stdout: "roto", stderr: "" } : { code: 0, stdout: "3 passed", stderr: "" }
}

beforeEach(async () => {
  ran = []
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "aio-gates-code-"))
  await fs.mkdir(path.join(tmp, "docs"), { recursive: true })
  await fs.mkdir(path.join(tmp, "src"), { recursive: true })
  await fs.writeFile(path.join(tmp, "docs", "a.md"), "# doc\n")
  await fs.writeFile(path.join(tmp, "src", "app.ts"), "export const x = 1\n")
})

afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

const card = (type: CardType, ...mayTouch: string[]) => ({ type, scope: { mayTouch, forbidden: [] } })

async function gate(c: ReturnType<typeof card>, scripts: Record<string, string>) {
  await fs.writeFile(path.join(tmp, "package.json"), JSON.stringify({ scripts }))
  const tooling = await detectTooling(tmp)
  const technical = await runTechnicalGates(tmp, tooling, runner, ["docs"], c)
  return consolidate("T-00", technical, [])
}

const withSecurity = (r: Awaited<ReturnType<typeof gate>>) =>
  consolidate("T-00", r.technical, [
    { phase: "secrecy", command: "scan", outcome: "pass", exitCode: 0, output: "0", detail: "limpio" },
  ])

describe("C08: card con código sin fases ejecutables", () => {
  it("build, typecheck, lint y test en na dan not_run aunque secretos pase", async () => {
    const result = withSecurity(await gate(card("implementation", "src/**"), {}))
    expect(result.technicalOutcome).toBe("not_run")
    expect(result.passed).toBe(false)
    const test = result.technical.find((r) => r.phase === "test")!
    expect(test.reason).toBe(NO_EXECUTABLE_PHASE_REASON)
  })

  it("una card docs con código en el scope tampoco pasa sin fases", async () => {
    expect(withSecurity(await gate(card("docs", "src/**"), {})).passed).toBe(false)
  })

  it("con una fase que sí corre, el resto en na no molesta", async () => {
    const result = withSecurity(await gate(card("implementation", "src/**"), { test: "x" }))
    expect(result.passed).toBe(true)
  })

  it("el tercer fallo idéntico deja la card bloqueada (C18)", async () => {
    const result = await gate(card("implementation", "src/**"), {})
    const output = result.technical.find((r) => r.outcome === "not_run")!.output
    let current = { id: "T-00", failureHistory: [] } as unknown as Card
    let blocked = false
    for (let i = 0; i < 3; i++) {
      const applied = recordFailure(current, output)
      current = applied.card
      blocked = applied.verdict.blocked
    }
    expect(blocked).toBe(true)
  })
})

describe("C08: cadena falsa del plan 01 en el motor", () => {
  it("una card implementation en un proyecto sin scripts no cierra", async () => {
    const office = new Office({ cwd: tmp, limits: DEFAULT_LIMITS, runner })
    await office.init()
    const state = await office.loadState("falso")
    await office.savePlan(state, [{ title: "T", type: "implementation", acceptance: ["a"], gate: "g" }])

    const result = await office.runGates(state, "T-00")
    expect(result.technicalOutcome).toBe("not_run")
    expect(result.passed).toBe(false)
  })
})

describe("C08: cierre de punta a punta de una card sin código (plan 01 Task 5)", () => {
  for (const type of ["exploration", "design", "docs"] as const) {
    it(`${type}: con un build que falla cierra con evidencia y review`, async () => {
      await fs.writeFile(path.join(tmp, "package.json"), JSON.stringify({ scripts: { build: "x", test: "x" } }))
      const office = new Office({ cwd: tmp, limits: DEFAULT_LIMITS, runner })
      await office.init()
      const state = await office.loadState("sin código")
      await office.savePlan(state, [
        { title: "T", type, acceptance: ["a"], gate: "g", scope: { mayTouch: ["docs/**"], forbidden: [] } },
      ])
      const owner = "e-a"
      const reviewer = "e-b"
      const roster = await office.loadRoster((await office.loadState()).runId)
      for (const id of [owner, reviewer]) {
        roster.agents[id] = { id, role: "dev", canDelegate: false } as unknown as (typeof roster.agents)[string]
      }
      await office.saveRoster(roster)
      const routed = await office.loadState()
      routed.cards["T-00"]!.owner = owner
      routed.cards["T-00"]!.reviewer = reviewer
      await office.saveState(routed)
      const claimed = await office.claimCard(await office.loadState(), owner, "T-00", "ses-a")
      expect(claimed.ok, claimed.reason).toBe(true)

      const submitted = await office.submitWork(
        await office.loadState(),
        "T-00",
        owner,
        { handoff: "h", evidence: "salida" },
        "ses-a",
      )
      expect(submitted.ok, submitted.reason).toBe(true)
      const reviewed = await office.submitReview(await office.loadState(), "T-00", reviewer, "approved", {
        review: "r",
        reason: "ok",
      })
      expect(reviewed.ok, reviewed.reason).toBe(true)
      await office.evidence.add(
        "T-00",
        evidenceFromArtifact(".oficina/artifacts/T-00/evidence.md", "T-00", "a", {
          recordedBy: owner,
          requirementIndex: 0,
        }),
      )

      const current = await office.loadState()
      const gates = await office.runGates(current, "T-00")
      expect(ran.filter((c) => c.includes("run "))).toEqual([])
      expect(gates.technical.find((r) => r.phase === "build")).toMatchObject({ outcome: "na", reason: CODE_FREE_REASON })
      const closed = await office.closeCard(current, "T-00", gates)
      expect(closed.ok, closed.reason).toBe(true)
      expect((await office.loadState()).cards["T-00"]!.state).toBe("done")
    })
  }
})

describe("C08: exploration, design y docs sin código", () => {
  for (const type of ["exploration", "design", "docs"] as const) {
    it(`${type}: no corre build ni test, registra na con motivo y pasa`, async () => {
      const result = withSecurity(await gate(card(type, "docs/**"), { build: "x", test: "x" }))
      expect(ran.filter((c) => c.includes("run "))).toEqual([])
      for (const phase of ["build", "typecheck", "lint", "test"]) {
        const found = result.technical.find((r) => r.phase === phase)!
        expect(found.outcome).toBe("na")
        expect(found.reason).toBe(CODE_FREE_REASON)
      }
      expect(result.technical.find((r) => r.phase === "secrecy")!.outcome).toBe("pass")
      expect(result.passed).toBe(true)
    })

    it(`${type}: con código en el scope corre los gates`, async () => {
      const result = withSecurity(await gate(card(type, "src/**"), { build: "x", test: "x" }))
      expect(ran.some((c) => c.includes("run build"))).toBe(true)
      expect(result.passed).toBe(false)
    })
  }

  it("secretos corre siempre", async () => {
    await fs.writeFile(path.join(tmp, "docs", "k.md"), `token = "${"abcd1234".repeat(2)}"\n`)
    const result = withSecurity(await gate(card("docs", "docs/**"), {}))
    expect(result.technical.find((r) => r.phase === "secrecy")!.outcome).toBe("fail")
    expect(result.passed).toBe(false)
  })
})

describe("isCodeFreeCard falla cerrado", () => {
  const free = (type: CardType, ...scope: string[]) => isCodeFreeCard(tmp, card(type, ...scope))

  it("solo documentos", async () => {
    expect(await free("docs", "docs/**")).toBe(true)
    expect(await free("docs", "**/*.md")).toBe(true)
    expect(await free("design", "docs/*.{md,mdx}", "README.md")).toBe(true)
    expect(await free("exploration")).toBe(true)
    expect(await free("design", "diseño/**")).toBe(true) // todavía no existe
  })

  it("cualquier código alcanzable lo invalida", async () => {
    expect(await free("docs", "**")).toBe(false)
    expect(await free("docs", "docs/**", "src/app.ts")).toBe(false)
    expect(await free("docs", "**/*.ts")).toBe(false)
    expect(await free("docs", "docs/*.{md,ts}")).toBe(false)
    expect(await free("docs", "package.json")).toBe(false)
    expect(await free("docs", "nuevo/script.py")).toBe(false)
    await fs.writeFile(path.join(tmp, "docs", "conf.js"), "x\n")
    expect(await free("docs", "docs/**")).toBe(false)
  })

  it("los demás tipos nunca están libres de código", async () => {
    expect(await free("implementation", "docs/**")).toBe(false)
    expect(await free("bugfix", "docs/**")).toBe(false)
  })
})

