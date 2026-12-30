// Findings of the T-04 review.
import { describe, it, expect } from 'vitest'
import { mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

import { handle } from '../src/hooks/desk.js'
import { ROOT, event, office, openRun, preTool, seatWorkers, state, workspace } from './helpers.js'

const second = { rootConversationId: 'conv-other' }

async function team(ws: string, cap?: number) {
  const ids = await seatWorkers(ws, cap)
  const s = await state(ws)
  return ids.map((id) => ({ id, agentId: s.sessions[id]!.agentId, cardId: s.sessions[id]!.cardId! }))
}

const launch = (ws: string, tickets: string[]) =>
  preTool(ws, ROOT, 'invoke_subagent', { Subagents: tickets.map((id) => ({ Prompt: `AI-OFFICE ticket ${id}` })) })

/** A ticket for an owner to help on the other card: it holds no slot until launched. */
async function helpTicket(ws: string, agentId: string, cardId: string): Promise<string> {
  const out = await office(ws, ROOT, 'oficina_call', { purpose: 'help', agentId, cardId })
  const id = /tk-[0-9a-f]{12}/.exec(out.text)?.[0]
  if (!id) throw new Error(out.text)
  return id
}

describe('oficina_stop belongs to the coordinator', () => {
  it('a second root conversation cannot halt and take over', async () => {
    const ws = workspace()
    await openRun(ws)
    for (const action of ['halt', 'takeover', 'resume', 'release']) {
      const out = await office(ws, 'conv-other', 'oficina_stop', { action, reason: 'mine' }, second)
      expect(out.isError, action).toBe(true)
    }
    const after = await state(ws)
    expect(after.halt).toBeNull()
    expect(after.coordinator?.sessionId).toBe(ROOT)
  })
})

describe('shell writes to ~/.gemini', () => {
  const config = path.join(homedir(), '.gemini', 'config')

  it.each([
    ['a redirect', 'echo x > ~/.gemini/config/mcp_config.json'],
    ['an absolute path', `echo x > "${path.join(config, 'mcp_config.json')}"`],
    ['a PowerShell cmdlet', 'Set-Content -Path "$HOME/.gemini/settings.json" -Value x'],
    ['a change of directory', 'cd ~/.gemini/config; echo x > mcp_config.json'],
  ])('are denied through %s', async (_name, CommandLine) => {
    const ws = workspace()
    await openRun(ws)
    const out = await preTool(ws, ROOT, 'run_command', { CommandLine, Cwd: ws })
    expect(out.decision).toBe('deny')
    expect(out.reason).toContain('~/.gemini is host configuration')
  })

  it('are denied from a working directory inside it, and reading stays possible', async () => {
    const ws = workspace()
    await openRun(ws)
    expect((await preTool(ws, ROOT, 'run_command', { CommandLine: 'echo x > a.json', Cwd: config })).decision).toBe('deny')
    expect(await preTool(ws, ROOT, 'run_command', { CommandLine: 'cat ~/.gemini/settings.json', Cwd: ws })).toEqual({})
  })
})

describe('parallel cap with distinct tickets', () => {
  it('refuses N+1 in one call and keeps no partial reservation', async () => {
    const ws = workspace()
    const tickets = (await openRun(ws, 3)).map((t) => t.replace('AI-OFFICE ticket ', ''))
    const [a, b] = Object.values((await state(ws)).cards).map((c) => ({ id: c.id, owner: c.owner! }))
    const helpers = [await helpTicket(ws, a!.owner, b!.id), await helpTicket(ws, b!.owner, a!.id)]

    const out = await launch(ws, [...tickets, ...helpers])
    expect(out.decision).toBe('deny')
    expect(out.reason).toContain('cupo lleno')
    const after = await state(ws)
    expect(Object.keys(after.reservationLedger ?? {}).filter((k) => k.startsWith('launch:'))).toEqual([])
    for (const id of helpers) expect(after.tickets?.[id]?.claimedAt).toBeUndefined()
  })
})

describe('debts that keep an agent working', () => {
  it('a directed request blocks Stop until it is answered', async () => {
    const ws = workspace()
    const [a, b] = await team(ws, 3)
    await office(ws, a!.id, 'oficina_submit', { cardId: a!.cardId, handoff: 'done', evidence: 'ran tests' })
    await office(ws, b!.id, 'oficina_bus', { action: 'send', kind: 'QUESTION', to: [a!.agentId], body: 'which port?' })
    const out = await handle('Stop', event(ws, a!.id))
    expect(out.decision).toBe('continue')
    expect(out.reason).toContain('unanswered')
    const inbox = await office(ws, a!.id, 'oficina_bus', { action: 'receive' })
    const messageId = /m-[0-9a-f]+/.exec(inbox.text)![0]
    await office(ws, a!.id, 'oficina_mesa', { action: 'respond', messageId, kind: 'HELP_ACCEPT', body: '80' })
    expect(String((await handle('Stop', event(ws, a!.id))).reason ?? '')).not.toContain('unanswered')
  })

  it('rejects a gate with every phase not applicable, through the server', async () => {
    const ws = workspace()
    mkdirSync(path.join(ws, 'a'))
    const [a] = await team(ws)
    await office(ws, a!.id, 'oficina_submit', { cardId: a!.cardId, handoff: 'done', evidence: 'none' })
    await handle('Stop', event(ws, a!.id))
    const call = await office(ws, ROOT, 'oficina_call', { cardId: a!.cardId, purpose: 'review' })
    const ticket = /tk-[0-9a-f]{12}/.exec(call.text)![0]
    await launch(ws, [ticket])
    await office(ws, 'conv-reviewer', 'oficina_join', { ticket })
    const verdict = await office(ws, 'conv-reviewer', 'oficina_review', {
      cardId: a!.cardId, verdict: 'approved', reason: 'ok', review: 'checked',
    })
    expect((await state(ws)).cards[a!.cardId]!.approval, verdict.text).toBeDefined()

    const gate = await office(ws, ROOT, 'oficina_gate', { cardId: a!.cardId })
    expect(gate.text).toContain('gates FAIL')
    expect(gate.text).toContain('NOT_RUN')
    expect((await state(ws)).cards[a!.cardId]!.state).not.toBe('done')
    expect(readFileSync(path.join(ws, '.oficina', 'artifacts', a!.cardId, 'gates.md'), 'utf-8')).toContain('NOT_RUN')
  })
})
