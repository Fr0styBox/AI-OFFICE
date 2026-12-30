/**
 * A simulated OpenCode host: the real adapter and the real core engine, over a
 * temporary project, with a `ctx` that behaves like the host where the office
 * depends on it (sessions have a parent, unknown sessions do not exist, a tool
 * runs only after `execute.before` lets it).
 *
 * It is not a real OpenCode session: what OpenCode itself does is checked by hand
 * (plan 01, Task 9).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { OfficeFactory, type Office } from 'ai-office-core'
import { OpenCodeAdapter } from '../src/OpenCodeAdapter.js'

export interface FakeTool {
  execute: (input: unknown, ctx: unknown) => Promise<{ content: string }>
}
export type Hook = (event: unknown) => Promise<void>

export interface FakeHost {
  dir: string
  tools: Record<string, FakeTool>
  hooks: Record<string, Hook>
  office: Office
  /** Runs an office tool as `sid`. A thrown error is returned as its message. */
  call(name: string, args: Record<string, unknown>, sid: string, agent?: string): Promise<string>
  /** A session the host knows about; with `parent`, a child of it. */
  newSession(parent?: string): string
  /** Sessions the office itself created, in order. */
  spawned: string[]
  /** Delivers a host event to whoever subscribed. */
  emit(event: { type: string; data?: { sessionID?: string } }): Promise<void>
  /** A native host tool: rejects when a hook denies it. */
  native(tool: string, input: Record<string, unknown>, sid: string): Promise<void>
  state(): any
  cleanup(): Promise<void>
}

export async function fakeHost(files: Record<string, string> = {}): Promise<FakeHost> {
  const dir = mkdtempSync(path.join(tmpdir(), 'aio-host-'))
  const project = { 'package.json': '{"scripts":{"test":"node -e \\"console.log(\'1 passed\')\\""}}', ...files }
  for (const [name, content] of Object.entries(project)) writeFileSync(path.join(dir, name), content)

  const sessions = new Map<string, string | undefined>()
  const spawned: string[] = []
  const tools: Record<string, FakeTool> = {}
  const hooks: Record<string, Hook> = {}
  let count = 0
  let calls = 0
  const events: unknown[] = []
  let wake = () => {}
  let closed = false

  const newSession = (parent?: string): string => {
    const id = `ses_${++count}`
    sessions.set(id, parent)
    return id
  }

  const ctx = {
    location: { directory: dir },
    options: {},
    session: {
      create: async (input: { parentID?: string }) => {
        const id = newSession(input.parentID)
        spawned.push(id)
        return { id }
      },
      prompt: async () => ({}),
      get: async ({ sessionID }: { sessionID: string }) => {
        if (!sessions.has(sessionID)) throw new Error(`session not found: ${sessionID}`)
        const parentID = sessions.get(sessionID)
        return { location: { directory: dir }, ...(parentID ? { parentID } : {}) }
      },
      synthetic: async () => ({}),
      hook: async (name: string, fn: Hook) => {
        hooks[`session.${name}`] = fn
      },
    },
    tool: {
      transform: async (fn: (editor: { add: (t: FakeTool & { name: string }) => void }) => void) =>
        fn({ add: (t) => (tools[t.name] = t) }),
      hook: async (name: string, fn: Hook) => {
        hooks[`tool.${name}`] = fn
      },
    },
    permission: { hook: async () => {} },
    event: {
      subscribe: async function* () {
        while (!closed) {
          if (events.length > 0) yield events.shift()
          else await new Promise<void>((resolve) => (wake = resolve))
        }
      },
    },
  }

  const adapter = new OpenCodeAdapter()
  await adapter.initialize({ projectRoot: dir })
  adapter.setContext(ctx as never)
  const factory = new OfficeFactory({ host: adapter })
  adapter.setOfficeFactory(factory)
  const office = factory.getPrimary(dir)
  await adapter.registerTools(office)
  await adapter.registerScopeGuardHooks()
  await adapter.registerContextHooks()

  const native = async (tool: string, input: Record<string, unknown>, sid: string): Promise<void> => {
    await hooks['tool.execute.before']!({ tool, input, sessionID: sid, id: `call_${++calls}` })
  }

  return {
    dir,
    tools,
    hooks,
    office,
    spawned,
    newSession,
    native,
    async emit(event) {
      events.push(event)
      wake()
    },
    async call(name, args, sid, agent = 'general') {
      const tool = tools[name]
      if (!tool) return `tool not registered: ${name}`
      try {
        await native(name, args, sid)
        const result = await tool.execute(args, { sessionID: sid, agent, messageID: `msg_${++calls}` })
        return result.content
      } catch (err) {
        return err instanceof Error ? err.message : String(err)
      }
    },
    state: () => JSON.parse(readFileSync(path.join(dir, '.oficina', 'state.json'), 'utf8')),
    async cleanup() {
      closed = true
      wake()
      await adapter.shutdown()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
