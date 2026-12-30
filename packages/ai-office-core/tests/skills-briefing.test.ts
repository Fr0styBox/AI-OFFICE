/** Todo briefing, de cualquier host, lleva la sección de skills. */
import { describe, it, expect } from "vitest"
import { buildBriefing, renderBriefing, renderBriefingPrompt } from "../src/briefing.js"
import { createFicha } from "../src/factory.js"
import type { Card } from "../src/types.js"

const card: Card = {
  id: "T-00", title: "Tipar el motor", type: "implementation", state: "todo", owner: null, reviewer: null,
  requiredCapabilities: ["typescript"], scope: { mayTouch: ["src/**"], forbidden: [] },
  acceptance: ["compila"], gate: "npm test", dependsOn: [], attempts: 0, rejections: 0,
  artifacts: "", result: null, helpRequests: [], helpHops: 0,
}

describe("briefing", () => {
  it("incluye las skills en el documento, el prompt y los artefactos", () => {
    const briefing = buildBriefing({
      ficha: createFicha({ role: "dev", capabilities: ["typescript"] }),
      card,
      objective: "o",
      skills: [1, 2, 3, 4, 5].map((n) => ({ name: `typescript-${n}`, description: "" })),
    })
    expect(renderBriefing(briefing)).toContain("typescript-5")
    expect(renderBriefingPrompt(briefing)).toContain("typescript-5")
    expect(briefing.artifacts.find((a) => a.filename === "protocolo.md")!.content).toContain("typescript-5")
    expect(briefing.sections).toHaveLength(10)
  })
})
