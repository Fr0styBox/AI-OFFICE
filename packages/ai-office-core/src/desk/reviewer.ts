/**
 * El reviewer de una card es un agente aparte (C07): nunca el owner y nunca
 * quien coordina. Si el router eligió uno de esos, la card recibe uno propio.
 */
import type { Office } from "../office.js"

export async function ensureIndependentReviewer(office: Office, cardId: string): Promise<string> {
  const state = await office.loadState()
  const card = state.cards[cardId]
  if (!card) throw new Error(`no existe la card ${cardId}`)
  const roster = await office.loadRoster(state.runId)
  const assigned = card.reviewer
  const entry = assigned ? roster.agents[assigned] : undefined
  if (assigned && entry && !entry.canDelegate && assigned !== card.owner) return assigned

  const id = `reviewer-${cardId}`
  await office.deploy(
    {
      id,
      role: "reviewer",
      displayName: `Independent reviewer of ${cardId}`,
      source: { kind: "factory", template: "desk/reviewer" } as never,
      capabilities: ["code-review", "testing", "security"],
      tools: ["read", "glob", "grep"],
      scope: { mayTouch: [], forbidden: ["**"] },
      canDelegate: false,
      delegateBudget: 0,
      peers: [],
      mustNot: ["edit files", "approve a criterion that was not demonstrated"],
      onFinish: "idle-join",
      escalateTo: "integrator",
    },
    card,
    roster,
    state,
  )
  await office.runUnderLock(async (fresh) => {
    fresh.cards[cardId]!.reviewer = id
    await office.saveState(fresh)
  })
  return id
}
