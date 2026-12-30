// Hand-written Antigravity events, shaped after the public hook docs.
// None of them was recorded from a real host (AG1 is pending).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach } from 'vitest'

import { handle, type HookEvent } from '../src/hooks/desk.js'
import { callTool } from '../src/desk/tools.js'
import { createOffice } from '../src/desk/office.js'

const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

export function workspace(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'agy desk '))
  dirs.push(dir)
  return dir
}

export const ROOT = 'conv-root'

export function event(ws: string, conversationId: string, extra: Partial<HookEvent> = {}): HookEvent {
  return { conversationId, rootConversationId: ROOT, workspacePaths: [ws], ...extra }
}

export function preTool(ws: string, conversationId: string, name: string, args: Record<string, unknown>, extra: Partial<HookEvent> = {}) {
  return handle('PreToolUse', event(ws, conversationId, { toolCall: { id: `call-${Math.random().toString(36).slice(2)}`, name, args }, ...extra }))
}

/** A full office call: the hook stamps the caller, then the server runs the tool. */
export async function office(ws: string, conversationId: string, tool: string, args: Record<string, unknown> = {}, extra: Partial<HookEvent> = {}) {
  const out = await preTool(ws, conversationId, 'call_mcp_tool', { ServerName: 'ai-office_office', ToolName: tool, Arguments: args }, extra)
  return callTool(tool, (out.overwrite as { Arguments: Record<string, unknown> }).Arguments)
}

export async function state(ws: string) {
  const o = createOffice(ws)
  await o.init()
  return o.loadState()
}

export const card = (id: string, area: string) => ({
  id,
  title: `work on ${area}`,
  type: 'implementation',
  scope: { mayTouch: [`${area}/**`], forbidden: [] },
  acceptance: [`${area} works`],
  gate: 'tests pass',
  // Without capabilities the router hands both cards to the commander.
  requiredCapabilities: [area === 'a' ? 'javascript' : 'testing'],
  dependsOn: [],
})

/** Opens a run with two disjoint cards and returns the tickets to launch. */
export async function openRun(ws: string, maxParallelAgents = 2): Promise<string[]> {
  const plan = await office(ws, ROOT, 'oficina_plan', {
    objective: 'two files',
    cards: [card('T-01', 'a'), card('T-02', 'b')],
    maxParallelAgents,
  })
  if (plan.isError) throw new Error(plan.text)
  const dispatch = await office(ws, ROOT, 'oficina_dispatch', {})
  const tickets = [...new Set(dispatch.text.match(/AI-OFFICE ticket tk-[0-9a-f]{12}/g) ?? [])]
  if (tickets.length === 0) throw new Error(dispatch.text)
  return tickets
}

/** Launches and seats the workers of a run; returns their conversation ids. */
export async function seatWorkers(ws: string, maxParallelAgents?: number): Promise<string[]> {
  const tickets = await openRun(ws, maxParallelAgents)
  const launch = await preTool(ws, ROOT, 'invoke_subagent', { Subagents: tickets.map((Prompt) => ({ Prompt })) })
  if (launch.decision === 'deny') throw new Error(String(launch.reason))
  const seated: string[] = []
  for (const [i, line] of tickets.entries()) {
    const id = `conv-worker-${i}`
    const joined = await office(ws, id, 'oficina_join', { ticket: line.replace('AI-OFFICE ticket ', '') })
    if (joined.isError) throw new Error(joined.text)
    seated.push(id)
  }
  return seated
}
