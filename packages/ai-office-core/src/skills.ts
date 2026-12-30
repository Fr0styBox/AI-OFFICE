/**
 * Skills instaladas por capability.
 *
 * La regla vive en código: cada briefing lista las skills que el agente tiene
 * que cargar, descubiertas en disco (sin red ni descargas). Si no alcanzan,
 * el briefing ordena crearlas con `skill-creator`.
 *
 * Al prompt solo entra el **nombre** de la skill, validado: la descripción es
 * texto de terceros y se usa únicamente para puntuar.
 */

import { readdirSync, readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { capabilityTokens, parseFrontmatter, stem, synonymsOf } from "./catalog.js"

export const MIN_SKILLS = 5
export const MAX_SKILLS = 8

export interface SkillInfo {
  /** Nombre invocable (`plugin:skill` si viene de un plugin). */
  name: string
  description: string
}

export interface SkillRoot {
  /** Carpeta cuyos hijos tienen `SKILL.md`. */
  dir: string
  /** Prefijo para skills de plugin. */
  plugin?: string
}

export interface SkillSelection {
  selected: Array<{ name: string; matched: string[] }>
  /** Capabilities pedidas que ninguna skill elegida cubre. */
  uncovered: string[]
}

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,80}$/

/** Dónde instala skills cada host, más los plugins de Claude Code. */
export function defaultSkillRoots(home = os.homedir(), projectDir?: string): SkillRoot[] {
  const project = projectDir ? [".claude", ".agents", ".opencode"].map((host) => [projectDir, host]) : []
  const personal = [".claude", ".agents", path.join(".config", "opencode"), ".codex", path.join(".gemini", "antigravity")]
  const roots: SkillRoot[] = [...project, ...personal.map((host) => [home, host])].map(([base, host]) => ({
    dir: path.join(base!, host!, "skills"),
  }))

  try {
    const file = path.join(home, ".claude", "plugins", "installed_plugins.json")
    const data = JSON.parse(readFileSync(file, "utf8")) as {
      plugins?: Record<string, Array<{ installPath?: string }>>
    }
    for (const [key, installs] of Object.entries(data.plugins ?? {})) {
      for (const { installPath } of installs) {
        if (installPath) roots.push({ dir: path.join(installPath, "skills"), plugin: key.split("@")[0] })
      }
    }
  } catch {
    // Sin plugins instalados.
  }
  return roots
}

/** Lee `<root>/<carpeta>/SKILL.md`. Sigue enlaces; la primera aparición de un nombre gana. */
export function discoverSkills(roots: SkillRoot[] = defaultSkillRoots()): SkillInfo[] {
  const found = new Map<string, SkillInfo>()
  for (const { dir, plugin } of roots) {
    let entries: string[]
    try {
      entries = readdirSync(dir).sort()
    } catch {
      continue
    }
    for (const entry of entries) {
      let content: string
      try {
        content = readFileSync(path.join(dir, entry, "SKILL.md"), "utf8")
      } catch {
        continue
      }
      const bare = parseFrontmatter(content).data.name || entry
      const name = plugin ? `${plugin}:${bare}` : bare
      if (!SAFE_NAME.test(name) || found.has(name)) continue
      found.set(name, { name, description: readDescription(content) })
    }
  }
  return [...found.values()]
}

/** `description:` en línea o como bloque YAML (`>`, `|` o líneas indentadas). */
function readDescription(content: string): string {
  const lines = content.replace(/\r\n/g, "\n").split("\n")
  const start = lines.findIndex((l) => l.startsWith("description:"))
  if (start === -1) return ""
  const parts = [lines[start]!.slice("description:".length).trim().replace(/^[>|][+-]?$/, "")]
  for (let i = start + 1; i < lines.length && /^\s+\S/.test(lines[i]!); i++) parts.push(lines[i]!.trim())
  return parts.join(" ").trim().replace(/^["']|["']$/g, "")
}

const stems = (text: string): Set<string> => new Set([...capabilityTokens(text.replace(/[-_:]/g, " "))].map(stem))

/**
 * Puntúa cada skill contra las capabilities **pedidas** (nombre o descripción).
 * Primero una skill por capability, después las de mayor puntaje. Ni el título
 * de la card ni la especialidad del rol cuentan: rellenar el mínimo con eso
 * escondía que faltaban skills.
 */
export function selectSkills(
  required: string[],
  skills: SkillInfo[],
  min = MIN_SKILLS,
  max = MAX_SKILLS,
): SkillSelection {
  const wanted = new Map<string, { aliases: string[]; hits: number }>()
  for (const phrase of required) {
    for (const token of capabilityTokens(phrase.replace(/[-_]/g, " "))) {
      if (!wanted.has(token)) wanted.set(token, { aliases: [...synonymsOf(token)].map(stem), hits: 0 })
    }
  }

  const indexed = skills.map((s) => ({ name: s.name, inName: stems(s.name), inText: stems(s.description) }))
  const has = (set: Set<string>, aliases: string[]) => aliases.some((a) => set.has(a))
  for (const want of wanted.values()) {
    want.hits = indexed.filter((s) => has(s.inName, want.aliases) || has(s.inText, want.aliases)).length
  }

  const scored = indexed
    .map((skill) => {
      let score = 0
      const matched: string[] = []
      for (const [token, want] of wanted) {
        const byName = has(skill.inName, want.aliases)
        if (!byName && !has(skill.inText, want.aliases)) continue
        // Un token que aparece en casi todas las skills discrimina poco.
        score += Math.log(1 + indexed.length / want.hits) * (byName ? 3 : 1)
        matched.push(token)
      }
      return { name: skill.name, matched, score }
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))

  const picked = new Set<(typeof scored)[number]>()
  for (const token of wanted.keys()) {
    if (picked.size >= max) break
    const best = scored.find((s) => s.matched.includes(token))
    if (best) picked.add(best)
  }
  for (const skill of scored) {
    if (picked.size >= min) break
    picked.add(skill)
  }

  const covered = new Set([...picked].flatMap((s) => s.matched))
  return {
    selected: [...picked].map(({ name, matched }) => ({ name, matched })),
    uncovered: required.filter(
      (phrase) => ![...capabilityTokens(phrase.replace(/[-_]/g, " "))].some((t) => covered.has(t)),
    ),
  }
}

let cache: { at: number; key: string; skills: SkillInfo[] } | undefined

/**
 * Descubrimiento con caché corta: un despacho arma varios briefings seguidos.
 * `projectDir` es el proyecto de la oficina; sin él no se miran skills de proyecto.
 */
export function installedSkills(projectDir?: string): SkillInfo[] {
  const roots = defaultSkillRoots(undefined, projectDir)
  const key = roots.map((r) => r.dir).join("|")
  if (!cache || cache.key !== key || Date.now() - cache.at > 30_000) {
    cache = { at: Date.now(), key, skills: discoverSkills(roots) }
  }
  return cache.skills
}

/** Bloque de skills que va dentro de cada briefing. */
export function renderSkillsSection(
  card: { title: string; requiredCapabilities: string[] },
  _ficha: { capabilities: string[] },
  skills: SkillInfo[] = installedSkills(),
): string {
  const { selected, uncovered } = selectSkills(card.requiredCapabilities, skills)

  const lines = [
    "**Skills obligatorias** (instaladas en este equipo; cargalas antes de empezar, con la tool de skills o leyendo su `SKILL.md`):",
    ...selected.map((s) => `- \`${s.name}\` (${s.matched.join(", ")})`),
  ]
  const short = MIN_SKILLS - selected.length
  if (short > 0 || uncovered.length > 0) {
    lines.push(
      "",
      [
        short > 0 ? `Para llegar a ${MIN_SKILLS} faltan ${short}.` : "",
        uncovered.length > 0 ? `Sin skill instalada: ${uncovered.join(", ")}.` : "",
        "Creá las que falten con la skill `skill-creator` antes de implementar. No descargues nada.",
      ].filter(Boolean).join(" "),
    )
  }
  return lines.join("\n")
}
