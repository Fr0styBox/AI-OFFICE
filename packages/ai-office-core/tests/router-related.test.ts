/** M1: sin match claro no se asigna un rol sin relación. */
import { describe, it, expect } from "vitest"
import { buildPanel, resolveRole, isRelatedMatch } from "../src/catalog.js"
import { routeCard } from "../src/router.js"
import type { Card, CatalogAgent, Roster, RosterEntry } from "../src/types.js"

function agent(slug: string, division: string, missions: string[]): CatalogAgent {
  const name = slug.split("-").join(" ")
  return {
    slug, division, displayName: name, description: missions.join(" "), vibe: "", path: `${division}/${slug}.md`,
    capabilities: missions.join(" ").toLowerCase().split(" "), missions, deliverables: [], advanced: [],
    rules: [], sections: {}, sourcePrompt: "", searchText: `${name} ${missions.join(" ")}`.toLowerCase(),
  }
}

const spatial = agent("gis-spatial-data-scientist", "gis", ["Analyze Spatial Data", "Model Geospatial Data Adapter"])

function card(caps: string[]): Card {
  return {
    id: "T-0", title: "t", type: "implementation", state: "todo", owner: null, reviewer: null,
    requiredCapabilities: caps, scope: { mayTouch: ["**"], forbidden: [] }, acceptance: [], gate: "g",
    dependsOn: [], attempts: 0, rejections: 0, artifacts: "", result: null, helpRequests: [], helpHops: 0,
  }
}

function roster(e: Partial<RosterEntry>): Roster {
  const entry = {
    id: "e-s", role: "gis-spatial-data-scientist", displayName: "S", state: "deployed", capabilities: ["spatial", "data"],
    fichaPath: "", currentCard: null, lease: null, idleSince: null, canAccept: true, helpGiven: 0, helpReceived: 0,
    helpedPeers: [], canDelegate: false, lastHeartbeat: "", source: { kind: "factory" }, ...e,
  } as RosterEntry
  return { version: 2, runId: "r", agents: { [entry.id]: entry }, updatedAt: "" }
}

function two(a: Partial<RosterEntry>, b: Partial<RosterEntry>): Roster {
  const r = roster({ ...a, id: "e-1" })
  r.agents["e-2"] = roster({ ...b, id: "e-2" }).agents["e-2"]!
  return r
}

describe("M1 en el router", () => {
  it("el rol canónico del tipo no gana si ignora las capabilities", () => {
    const res = routeCard(card(["codex", "sandbox"]), roster({ role: "frontend-developer", capabilities: ["react", "css"] }))
    expect(res.owner).toBeNull()
  })

  it("el rol canónico que sí cubre las capabilities se mantiene", () => {
    const res = routeCard(card(["codex", "sandbox"]), roster({ role: "developer", capabilities: ["codex"] }))
    expect(res.owner?.id).toBe("e-s")
  })

  it("la rotación respeta el umbral del 50%", () => {
    const r = two(
      { role: "developer", capabilities: ["codex", "sandbox", "cli"] },
      { role: "writer", capabilities: ["cli"] },
    )
    const res = routeCard(card(["codex", "sandbox", "cli"]), r, [], { ownerStreak: 3 })
    expect(res.owner?.id).toBe("e-1")
  })
})

describe("M1", () => {
  it("un especialista de otro dominio no toma una card de ingeniería", () => {
    const caps = ["data", "adapter"]
    expect(buildPanel([spatial], caps).primary).toBeNull()
    expect(resolveRole([spatial], caps, 0.7).needsFactory).toBe(true)
  })

  it("el mismo especialista sí entra cuando la card pide su dominio", () => {
    expect(buildPanel([spatial], ["spatial", "geospatial"]).primary?.agent.slug).toBe(spatial.slug)
  })

  it("cubrir menos de la mitad no es un match claro", () => {
    const eng = agent("engineering-cli-engineer", "engineering", ["Build CLI Tools"])
    expect(isRelatedMatch({ agent: eng, coverage: 1, matched: ["cli"], missing: [] }, ["cli", "codex", "sandbox"])).toBe(false)
  })

  it("el router no asigna por catálogo un agente sin relación", () => {
    const res = routeCard(card(["codex", "data", "sandbox"]), roster({}), [spatial])
    expect(res.owner).toBeNull()
  })

  it("el router no asigna por coincidencia de substring", () => {
    const res = routeCard(card(["ui"]), roster({ role: "writer", capabilities: ["guide"] }))
    expect(res.owner).toBeNull()
  })
})
