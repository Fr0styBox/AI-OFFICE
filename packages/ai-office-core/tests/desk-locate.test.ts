/** Task 11: localizar la oficina sin escanear subdirectorios y sin crear nada. */
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { locateOffice } from "../src/desk/locate.js"
import { resolvePaths, resolveProjectRoot } from "../src/paths.js"

let tmp: string

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "desk-locate-")))
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

const put = async (rel: string, body = "{}") => {
  const file = path.join(tmp, rel)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, body)
}
const tree = async () => (await fs.readdir(tmp, { recursive: true })).sort()

describe("locateOffice", () => {
  it("sin oficina devuelve null y no crea nada", async () => {
    await put("pkg/package.json")
    const before = await tree()
    expect(locateOffice(path.join(tmp, "pkg"))).toBeNull()
    expect(await tree()).toEqual(before)
  })

  it("en un monorepo encuentra la oficina de la raíz desde un paquete, sin parar en sus marcadores", async () => {
    await put(".oficina/state.json")
    await put("packages/a/package.json")
    await put("packages/a/src/x.ts", "")
    const before = await tree()
    expect(locateOffice(path.join(tmp, "packages", "a", "src"))).toBe(tmp)
    expect(await tree()).toEqual(before)
  })

  it("un .oficina sin state.json no cuenta", async () => {
    await put(".oficina/config.json")
    expect(locateOffice(tmp)).toBeNull()
  })

  it("un state.json en cuarentena sigue siendo una oficina (el guard debe fallar cerrado)", async () => {
    await put(".oficina/state.json.corrupt-1")
    expect(locateOffice(tmp)).toBe(tmp)
  })

  it("no mira subdirectorios", async () => {
    await put("hijo/.oficina/state.json")
    expect(locateOffice(tmp)).toBeNull()
  })

  it("nunca devuelve el home ni la raíz del disco", () => {
    expect(locateOffice(os.homedir())).toBeNull()
    expect(locateOffice(path.parse(tmp).root)).toBeNull()
  })
})

describe("resolveProjectRoot sin escaneo", () => {
  it("un directorio sin marcador con muchos subproyectos no se recorre", async () => {
    for (let i = 0; i < 30; i += 1) await put(`sub${i}/src/a.ts`, "")
    await put("unico/package.json")
    expect(path.resolve(await resolveProjectRoot(tmp))).toBe(tmp)
  })

  it("usa la oficina de un ancestro", async () => {
    await put(".oficina/state.json")
    await put("packages/a/package.json")
    expect(await resolveProjectRoot(path.join(tmp, "packages", "a"))).toBe(tmp)
  })

  it("home y raíz de disco fallan con mensaje accionable, sin crear .oficina", async () => {
    await expect(resolveProjectRoot(os.homedir())).rejects.toThrow(/root:|carpeta/)
    await expect(resolveProjectRoot(path.parse(tmp).root)).rejects.toThrow(/root:|carpeta/)
    await expect(resolvePaths(path.parse(tmp).root)).rejects.toThrow(/root:|carpeta/)
  })
})
