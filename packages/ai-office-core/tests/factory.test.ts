/** M1: el rol fabricado es de ingeniería y trae las 10 secciones. */
import { describe, it, expect, afterEach, beforeEach } from "vitest"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { createFicha, createPersistentAgent } from "../src/factory.js"

let tmp: string
beforeEach(async () => { tmp = await fs.mkdtemp(path.join(os.tmpdir(), "oficina-factory-")) })
afterEach(async () => { await fs.rm(tmp, { recursive: true, force: true }) })

const h2 = (text: string) => text.split("\n").filter((l) => l.startsWith("## "))
const input = { role: "implementador-codex", capabilities: ["codex", "cli"] }

describe("factory", () => {
  it("la ficha trae un rol de ingeniería de 10 secciones", () => {
    const source = createFicha(input).source
    const prompt = source.kind === "factory" ? String(source.sourcePrompt) : ""
    expect(h2(prompt)).toHaveLength(10)
    expect(prompt).toContain("ingeniero de software")
  })

  it("el archivo persistente trae las mismas 10 secciones", async () => {
    const { filePath } = await createPersistentAgent(tmp, input)
    const text = await fs.readFile(filePath, "utf8")
    expect(h2(text)).toHaveLength(10)
    expect(text).toContain("software engineer")
  })
})
