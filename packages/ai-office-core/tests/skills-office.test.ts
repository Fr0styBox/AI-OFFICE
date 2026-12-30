/** El briefing de la oficina ve las skills del proyecto de la oficina, no las de process.cwd(). */
import { it, expect } from "vitest"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Office } from "../src/office.js"
import { createFicha } from "../src/factory.js"
import { renderBriefing } from "../src/briefing.js"
import type { Card } from "../src/types.js"

it("office.buildBriefing lista la skill instalada en el proyecto de la oficina", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "oficina-skills-office-"))
  try {
    const dir = path.join(tmp, ".claude", "skills", "zzqx-project-skill")
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, "SKILL.md"), "---\nname: zzqx-project-skill\ndescription: zzqx\n---\n")
    await fs.writeFile(path.join(tmp, "package.json"), "{}")
    const office = new Office({ cwd: tmp })
    await office.init()
    const card: Card = {
      id: "T-00", title: "t", type: "implementation", state: "todo", owner: null, reviewer: null,
      requiredCapabilities: ["zzqx"], scope: { mayTouch: ["**"], forbidden: [] }, acceptance: ["a"], gate: "g",
      dependsOn: [], attempts: 0, rejections: 0, artifacts: "", result: null, helpRequests: [], helpHops: 0,
    }
    const briefing = office.buildBriefing(createFicha({ role: "dev", capabilities: ["zzqx"] }), card)
    expect(renderBriefing(briefing)).toContain("zzqx-project-skill")
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})
