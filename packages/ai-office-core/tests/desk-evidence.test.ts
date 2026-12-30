import { describe, it, expect, beforeEach, afterEach } from "vitest"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  buildEvidenceGraph,
  canCloseCard,
  evidenceFromArtifact,
  validateEvidence,
  type EvidenceCheckInput,
} from "../src/evidence.js"

let tmp: string
let officeDir: string
let outside: string

const GATES = [
  "# Gates — T-00",
  "",
  "## Técnico",
  "",
  "| # | Fase | Comando | Resultado | Detalle | Motivo |",
  "|---|------|---------|-----------|---------|--------|",
  "| 1 | build | `—` | NA | sin script | sin script |",
  "| 2 | test | `npm run test` | PASS | exit 0 | — |",
  "| 3 | lint | `npm run lint` | FAIL | exit 1 | rojo |",
  "",
  "## Salida de los comandos",
  "",
  "```",
  "| 9 | typecheck | `falso` | PASS | inyectado desde la salida | — |",
  "```",
].join("\n")

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "aio-ev-"))
  outside = await fs.mkdtemp(path.join(os.tmpdir(), "aio-out-"))
  officeDir = path.join(tmp, ".oficina")
  await fs.mkdir(path.join(officeDir, "artifacts", "T-00"), { recursive: true })
  await fs.mkdir(path.join(tmp, "tests"), { recursive: true })
  await fs.writeFile(path.join(tmp, "tests", "login.test.ts"), 'it("rechaza password vacío", () => {})\n')
  await fs.writeFile(path.join(officeDir, "artifacts", "T-00", "evidence.md"), "salida real\n")
  await fs.writeFile(path.join(officeDir, "state.json"), "{}")
  await fs.writeFile(path.join(tmp, "empty.md"), "")
  await fs.writeFile(path.join(outside, "x.md"), "fuera\n")
})

afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
  await fs.rm(outside, { recursive: true, force: true })
})

const check = (over: Partial<EvidenceCheckInput>) =>
  validateEvidence({
    kind: "artifact",
    ref: ".oficina/artifacts/T-00/evidence.md",
    cardId: "T-00",
    projectRoot: tmp,
    officeDir,
    recordedBy: "worker",
    owner: "worker",
    reviewer: "rev",
    ...over,
  })

describe("C06: autor de la evidencia", () => {
  it("acepta owner y reviewer", async () => {
    expect((await check({})).ok).toBe(true)
    expect((await check({ recordedBy: "rev" })).ok).toBe(true)
  })

  it("rechaza a un tercero y a una card sin owner ni reviewer", async () => {
    expect((await check({ recordedBy: "nobody" })).ok).toBe(false)
    expect((await check({ recordedBy: "", owner: "", reviewer: null })).ok).toBe(false)
    expect((await check({ owner: null, reviewer: null })).ok).toBe(false)
  })
})

describe("C06: la referencia existe", () => {
  it("artifact inexistente, vacío, directorio o fuera del proyecto se rechaza", async () => {
    for (const ref of ["fake", "", "   ", "empty.md", "tests", path.join(outside, "x.md"), "../x.md"]) {
      expect((await check({ ref })).ok, ref).toBe(false)
    }
  })

  it("el estado de la oficina y artefactos de otra card no son evidencia", async () => {
    await fs.mkdir(path.join(officeDir, "artifacts", "T-01"), { recursive: true })
    await fs.writeFile(path.join(officeDir, "artifacts", "T-01", "handoff.md"), "ajeno\n")
    expect((await check({ ref: ".oficina/state.json" })).ok).toBe(false)
    expect((await check({ ref: ".oficina/artifacts/T-01/handoff.md" })).ok).toBe(false)
  })

  it("gate exige una fase en PASS en gates.md", async () => {
    expect((await check({ kind: "gate", ref: "test" })).ok).toBe(false) // sin gates.md
    await fs.writeFile(path.join(officeDir, "artifacts", "T-00", "gates.md"), GATES)
    const ok = await check({ kind: "gate", ref: "gate:test" })
    expect(ok).toEqual({ ok: true, ref: "gate:test" })
    // NA no es PASS, FAIL tampoco, y la salida de un comando no cuenta como fila.
    for (const ref of ["build", "lint", "typecheck", "inventado"]) {
      expect((await check({ kind: "gate", ref })).ok, ref).toBe(false)
    }
  })

  it("test exige un archivo real (y el nombre, si se cita) o un gate test en PASS", async () => {
    expect((await check({ kind: "test", ref: "fake" })).ok).toBe(false)
    expect((await check({ kind: "test", ref: "npm test" })).ok).toBe(false)
    expect((await check({ kind: "test", ref: "tests/login.test.ts" })).ok).toBe(true)
    expect((await check({ kind: "test", ref: "tests/login.test.ts::rechaza password vacío" })).ok).toBe(true)
    expect((await check({ kind: "test", ref: "tests/login.test.ts::no existe" })).ok).toBe(false)
    await fs.writeFile(path.join(officeDir, "artifacts", "T-00", "gates.md"), GATES)
    expect((await check({ kind: "test", ref: "npm test" })).ok).toBe(true)
  })

  it("el gate test PASS solo respalda etiquetas de comando, nunca rutas ni texto libre", async () => {
    await fs.writeFile(path.join(officeDir, "artifacts", "T-00", "gates.md"), GATES)
    for (const ref of ["npm test", "pnpm run test", "npm run test:unit", "vitest run", "cargo test", "go test ./..."]) {
      expect((await check({ kind: "test", ref })).ok, ref).toBe(true)
    }
    for (const ref of [
      "fake",
      "tests/no-existe.test.ts::x",
      "tests/no-existe.test.ts",
      "no-existe.test.ts",
      "npm test tests/no-existe.test.ts",
      "npm test::x",
      "npm testfake",
    ]) {
      expect((await check({ kind: "test", ref })).ok, ref).toBe(false)
    }
  })

  it("el evidence.md pendiente que escribe submitWork no es evidencia", async () => {
    const ref = ".oficina/artifacts/T-00/evidence.md"
    await fs.writeFile(path.join(tmp, ref), "# Evidencia — T-00\n\n(pendiente: el owner no adjuntó evidencia)\n")
    for (const kind of ["artifact", "inspection", "test"] as const) {
      expect((await check({ kind, ref })).ok, kind).toBe(false)
    }
    // Una evidencia real que cita el marcador sigue valiendo.
    await fs.writeFile(path.join(tmp, ref), "$ npm test\n1 passed\nAntes decía (pendiente: el owner no adjuntó evidencia)\n")
    expect((await check({ ref })).ok).toBe(true)
  })

  it("un gates.md con fases en FAIL o NOT_RUN no es evidencia", async () => {
    const ref = ".oficina/artifacts/T-00/gates.md"
    for (const outcome of ["FAIL", "NOT_RUN"]) {
      await fs.writeFile(path.join(tmp, ref), GATES.replace("| FAIL |", `| ${outcome} |`))
      expect((await check({ ref })).ok, outcome).toBe(false)
      expect((await check({ kind: "inspection", ref: `${ref}:3` })).ok, outcome).toBe(false)
    }
    await fs.writeFile(path.join(tmp, ref), GATES.replace("| FAIL |", "| PASS |"))
    expect((await check({ ref })).ok).toBe(true)
  })

  it("inspection exige un archivo real, con línea opcional", async () => {
    expect((await check({ kind: "inspection", ref: "lo miré" })).ok).toBe(false)
    expect((await check({ kind: "inspection", ref: "tests/login.test.ts:1" })).ok).toBe(true)
  })

  it("external exige una URL http(s)", async () => {
    expect((await check({ kind: "external", ref: "confía en mí" })).ok).toBe(false)
    expect((await check({ kind: "external", ref: "https://example.com/informe" })).ok).toBe(true)
  })
})

describe("C06: cada criterio necesita evidencia", () => {
  it("por defecto todos los criterios son obligatorios, también el tercero", () => {
    const card = { id: "T-00", acceptance: ["a", "b", "c"] }
    const nodes = ["a", "b"].map((r, i) => evidenceFromArtifact("x.md", "T-00", r, { requirementIndex: i }))
    const verdict = canCloseCard(buildEvidenceGraph(card, nodes))
    expect(verdict.ok).toBe(false)
    expect(verdict.reason).toContain("«c»")
  })
})

describe("M4: fecha real", () => {
  it("sin reloj ni recordedAt usa la hora actual, no 1970", () => {
    const before = Date.now()
    const node = evidenceFromArtifact("x.md", "T-00", "a")
    expect(Date.parse(node.recordedAt)).toBeGreaterThanOrEqual(before)
    expect(Date.parse(node.recordedAt)).toBeLessThanOrEqual(Date.now())
  })
})
