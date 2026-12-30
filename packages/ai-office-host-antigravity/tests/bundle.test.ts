// The two programs as installed: built, alone in a folder with no node_modules.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { ROOT, office, openRun, state } from './helpers.js'

const pkg = path.resolve(import.meta.dirname, '..')
const out = mkdtempSync(path.join(tmpdir(), 'agy plugin '))
const hook = path.join(out, 'hooks', 'desk.mjs')

beforeAll(() => {
  execFileSync(process.execPath, [path.join(pkg, 'scripts', 'bundle.mjs')], { env: { ...process.env, BUNDLE_OUT: out } })
}, 120000)
afterAll(() => rmSync(out, { recursive: true, force: true }))

const run = (name: string, input: string, env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [hook, name], { cwd: out, input, encoding: 'utf-8', env: { ...process.env, ...env } })

/** A project whose run has open cards, coordinated by conversation `conv-root`. */
async function project(dir: string): Promise<string> {
  await openRun(dir)
  return dir
}

const stop = (workspace: string, env: Record<string, string> = {}) =>
  JSON.parse(run('Stop', JSON.stringify({ conversationId: ROOT, workspacePaths: [workspace] }), env).stdout)

describe('the hook as a process', () => {
  it('denies with exit 0 on an event it cannot read, and when its timer expires first', () => {
    for (const r of [run('PreToolUse', 'not json'), run('PreToolUse', '{}', { AI_OFFICE_HOOK_TIMEOUT_MS: '0' })]) {
      expect(r.status, r.stderr).toBe(0)
      expect(JSON.parse(r.stdout).decision).toBe('deny')
    }
  })

  it('never traps the user on Stop', () => {
    const r = run('Stop', 'not json')
    expect(r.status, r.stderr).toBe(0)
    expect(JSON.parse(r.stdout)).toEqual({})
  })

  it('finds the office of a monorepo through intermediate project markers', async () => {
    let dir = await project(mkdtempSync(path.join(out, 'mono-')))
    for (const name of ['apps', 'web', 'src']) {
      dir = path.join(dir, name)
      mkdirSync(path.join(dir, '.git'), { recursive: true })
      writeFileSync(path.join(dir, 'package.json'), '{}')
    }
    expect(stop(dir).decision).toBe('continue')
  })

  it('ignores the office kept in the user home (B1)', async () => {
    const home = await project(mkdtempSync(path.join(out, 'home-')))
    const app = path.join(home, 'code', 'app')
    mkdirSync(app, { recursive: true })
    for (const dir of [app, home]) expect(stop(dir, { HOME: home, USERPROFILE: home })).toEqual({})
  })
})

describe('two hook processes at once', () => {
  const hookAsync = (input: object) =>
    new Promise<{ decision?: string; reason?: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [hook, 'PreToolUse'], { cwd: out, stdio: ['pipe', 'pipe', 'inherit'] })
      let stdout = ''
      child.stdout!.on('data', (d) => { stdout += d })
      child.on('error', reject)
      child.on('close', () => resolve(JSON.parse(stdout)))
      child.stdin!.end(JSON.stringify(input))
    })

  it('never give the last free slot to both of two different tickets', async () => {
    const ws = mkdtempSync(path.join(out, 'cap-'))
    await openRun(ws, 3)
    const cards = Object.values((await state(ws)).cards)
    const tickets: string[] = []
    for (const [agent, card] of [[cards[0]!, cards[1]!], [cards[1]!, cards[0]!]]) {
      const called = await office(ws, ROOT, 'oficina_call', { purpose: 'help', agentId: agent!.owner, cardId: card!.id })
      tickets.push(/tk-[0-9a-f]{12}/.exec(called.text)![0])
    }
    const results = await Promise.all(
      tickets.map((id) =>
        hookAsync({
          conversationId: ROOT,
          workspacePaths: [ws],
          toolCall: { name: 'invoke_subagent', args: { Subagents: [{ Prompt: `AI-OFFICE ticket ${id}` }] } },
        }),
      ),
    )
    expect(results.map((r) => r.decision).sort(), JSON.stringify(results)).toEqual(['allow', 'deny'])
    expect(results.find((r) => r.decision === 'deny')!.reason).toContain('cupo lleno')
  })
})

describe('the MCP server over stdio', () => {
  it('lists the office tools and accepts a call the hook stamped', async () => {
    const workspace = mkdtempSync(path.join(out, 'ws-'))
    const server = spawn(process.execPath, [path.join(out, 'mcp', 'server.mjs')], { cwd: out, stdio: ['pipe', 'pipe', 'inherit'] })
    const lines = createInterface({ input: server.stdout! })[Symbol.asyncIterator]()
    const send = (message: object) => server.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
    const reply = async () => JSON.parse((await lines.next()).value as string)
    try {
      send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })
      await reply()
      send({ method: 'notifications/initialized' })
      send({ id: 2, method: 'tools/list' })
      expect((await reply()).result.tools.map((t: { name: string }) => t.name)).toContain('oficina_join')

      const plan = {
        objective: 'o',
        cards: [{ id: 'T-01', title: 't', type: 'implementation', scope: { mayTouch: ['a/**'], forbidden: [] }, acceptance: ['x'], gate: 'g', requiredCapabilities: [], dependsOn: [] }],
      }
      const event = {
        conversationId: 'c',
        workspacePaths: [workspace],
        toolCall: { name: 'call_mcp_tool', args: { ServerName: 'ai-office_office', ToolName: 'oficina_plan', Arguments: plan } },
      }
      const stamped = JSON.parse(run('PreToolUse', JSON.stringify(event)).stdout)
      send({ id: 3, method: 'tools/call', params: { name: 'oficina_plan', arguments: stamped.overwrite.Arguments } })
      const planned = await reply()
      expect(planned.result.isError, planned.result.content[0].text).toBeFalsy()
      expect(planned.result.content[0].text).toContain('Plan guardado')
    } finally {
      const closed = new Promise((resolve) => server.once('close', resolve))
      server.kill()
      await closed
    }
  }, 30000)
})
