// AG5: bus delivery, Stop and the team rule.
import { describe, it, expect } from 'vitest'
import path from 'node:path'

import { handle } from '../src/hooks/desk.js'
import { ROOT, event, office, preTool, seatWorkers, state, workspace } from './helpers.js'

const stop = (ws: string, who: string, extra: Record<string, unknown> = {}) =>
  handle('Stop', event(ws, who, { terminationReason: 'NO_TOOL_CALL', fullyIdle: true, ...extra }))
const think = (ws: string, who: string) => handle('PreInvocation', event(ws, who))

async function team(ws: string, cap?: number) {
  const ids = await seatWorkers(ws, cap)
  const s = await state(ws)
  return ids.map((id) => ({ id, agentId: s.sessions[id]!.agentId, cardId: s.sessions[id]!.cardId! }))
}

describe('bus', () => {
  it('injects a new message once', async () => {
    const ws = workspace()
    const [a, b] = await team(ws)
    await office(ws, a!.id, 'oficina_bus', { action: 'send', kind: 'HELP_REQUEST', to: [b!.agentId], body: 'a hand', subject: a!.cardId })
    const first = await think(ws, b!.id)
    expect(JSON.stringify(first.injectSteps)).toContain('HELP_REQUEST')
    expect(await think(ws, b!.id)).toEqual({})
  })
})

describe('Stop', () => {
  it('keeps a worker with an open card, up to a cap kept on disk', async () => {
    const ws = workspace()
    const [a] = await team(ws)
    for (let i = 0; i < 3; i++) {
      const out = await stop(ws, a!.id)
      expect(out.decision).toBe('continue')
      expect(out.reason).toContain(a!.cardId)
    }
    expect(await stop(ws, a!.id)).toEqual({})
    const s = await state(ws)
    expect(s.sessions[a!.id]!.released).toBe(true)
    // The seat survives, so a message wakes the same worker.
    await think(ws, a!.id)
    expect((await state(ws)).sessions[a!.id]!.released).toBeFalsy()
  })

  it('lets the agent stop on user cancel, error and halt', async () => {
    const ws = workspace()
    const [a] = await team(ws)
    expect(await stop(ws, a!.id, { terminationReason: 'USER_CANCELED' })).toEqual({})
    expect(await stop(ws, a!.id, { error: 'model error' })).toEqual({})
    await office(ws, ROOT, 'oficina_stop', { action: 'halt', reason: 'enough' })
    expect(await stop(ws, a!.id)).toEqual({})
    expect(await stop(ws, ROOT)).toEqual({})
  })

  it('sends a worker that delivered to help its teammate', async () => {
    const ws = workspace()
    // A spare slot for the reviewer of the delivered card.
    const [a, b] = await team(ws, 3)
    const submit = await office(ws, a!.id, 'oficina_submit', { cardId: a!.cardId, handoff: 'done', evidence: 'ran tests' })
    expect(submit.text).toContain(b!.cardId)
  })

  it('tells the coordinator about open cards and idle workers', async () => {
    const ws = workspace()
    const [a] = await team(ws)
    for (let i = 0; i < 4; i++) await stop(ws, a!.id)
    const out = await stop(ws, ROOT)
    expect(out.decision).toBe('continue')
    expect(out.reason).toContain(a!.cardId)
    expect(out.reason).toContain(`send_message to conversation ${a!.id}`)
    expect(await stop(ws, ROOT, { fullyIdle: false })).toEqual({})
  })

  it('leaves a second root conversation and a workspace without run alone', async () => {
    const ws = workspace()
    await team(ws)
    expect(await handle('Stop', event(ws, 'conv-other', { rootConversationId: 'conv-other' }))).toEqual({})
    expect(await stop(workspace(), ROOT)).toEqual({})
    expect(await preTool(workspace(), ROOT, 'read_file', { AbsolutePath: path.join(ws, 'x') })).toEqual({})
  })
})
