// AG4: native subagent launch, seats and the reviewer.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { handle } from '../src/hooks/desk.js'
import { ROOT, event, office, openRun, preTool, seatWorkers, state, workspace } from './helpers.js'

const launch = (ws: string, prompts: string[], extra: Record<string, unknown> = {}, who = ROOT) =>
  preTool(ws, who, 'invoke_subagent', { Subagents: prompts.map((Prompt) => ({ Prompt, ...extra })) })

describe('invoke_subagent under an open run', () => {
  it('rewrites each ticket into the engine briefing', async () => {
    const ws = workspace()
    const tickets = await openRun(ws)
    const out = await launch(ws, tickets, { TypeName: 'anything', Workspace: 'share' })
    expect(out.decision).toBe('allow')
    const [first] = (out.overwrite as any).Subagents
    expect(first).toMatchObject({ TypeName: 'ai-office-worker', Workspace: 'inherit' })
    expect(first.Prompt).toContain('oficina_join')
    expect(first.Prompt.length).toBeGreaterThan(200)
  })

  it('refuses a launch without ticket, a branch workspace and define_subagent', async () => {
    const ws = workspace()
    const [ticket] = await openRun(ws)
    expect((await launch(ws, ['just do it'])).decision).toBe('deny')
    expect((await launch(ws, [ticket!], { Workspace: 'branch' })).decision).toBe('deny')
    expect((await preTool(ws, ROOT, 'define_subagent', { Name: 'x' })).decision).toBe('deny')
  })

  it('refuses N+1 in one call without keeping partial reservations', async () => {
    const ws = workspace()
    const tickets = await openRun(ws)
    const out = await launch(ws, [...tickets, tickets[0]!])
    expect(out.decision).toBe('deny')
    expect((await launch(ws, tickets)).decision).toBe('allow')
  })

  it('two hooks at once never launch the same ticket twice', async () => {
    const ws = workspace()
    const tickets = await openRun(ws)
    const both = await Promise.all([launch(ws, tickets), launch(ws, tickets)])
    expect(both.map((o) => o.decision).sort()).toEqual(['allow', 'deny'])
  })

  it('members cannot launch agents', async () => {
    const ws = workspace()
    const [worker] = await seatWorkers(ws)
    expect((await launch(ws, ['x'], {}, worker!)).decision).toBe('deny')
  })
})

describe('independent review', () => {
  it('only the reviewer called for the card records the verdict', async () => {
    const ws = workspace()
    const [worker] = await seatWorkers(ws)
    const cardId = (await state(ws)).sessions[worker!]!.cardId!
    const submit = await office(ws, worker!, 'oficina_submit', { cardId, handoff: 'done', evidence: 'ran tests' })
    expect((await state(ws)).cards[cardId]!.state, submit.text).toBe('review')

    const verdict = { cardId, verdict: 'approved', reason: 'ok', review: 'checked' }
    expect((await office(ws, worker!, 'oficina_review', verdict)).text).toContain('OFICINA')
    expect((await office(ws, ROOT, 'oficina_review', verdict)).text).toContain('OFICINA')

    // The delivered worker stops, which frees the slot the reviewer needs.
    await handle('Stop', event(ws, worker!))
    const call = await office(ws, ROOT, 'oficina_call', { cardId, purpose: 'review' })
    const id = /tk-[0-9a-f]{12}/.exec(call.text)![0]
    const out = await launch(ws, [`AI-OFFICE ticket ${id}`])
    expect(out.decision, String(out.reason)).toBe('allow')
    expect((out.overwrite as any).Subagents[0].TypeName).toBe('reviewer')
    const joined = await office(ws, 'conv-reviewer', 'oficina_join', { ticket: id })
    expect(joined.text).toContain('review')
    expect((await preTool(ws, 'conv-reviewer', 'write_file', { TargetFile: path.join(ws, 'a', 'x') })).decision).toBe('deny')
  })
})

describe('agent definitions', () => {
  const read = (name: string) => {
    const body = readFileSync(path.resolve(import.meta.dirname, '..', 'agents', name), 'utf-8')
    return /^---\n([\s\S]*?)\n---/.exec(body.replace(/\r\n/g, '\n'))![1]!
  }
  it('both can reach the office through MCP, and the reviewer has no write tools', () => {
    for (const name of ['reviewer.md', 'ai-office-worker.md']) expect(read(name)).toContain('- call_mcp_tool')
    expect(read('reviewer.md')).not.toMatch(/- (write_file|edit_file|run_command)/)
    expect(read('ai-office-worker.md')).toContain('- write_file')
  })
})
