/** The two programs Codex would run, built from source: MCP over stdio and one hook process per event. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync, spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { card } from './harness.js'

const pkg = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
let out: string
let proj: string
let env: NodeJS.ProcessEnv
let server: ChildProcessWithoutNullStreams
let nextId = 0
const waiting = new Map<number, (v: any) => void>()

const rpc = (method: string, params: unknown): Promise<any> => {
  const id = ++nextId
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  return new Promise((resolve) => waiting.set(id, resolve))
}
const hook = (handler: string, input: Record<string, unknown>) =>
  spawnSync(process.execPath, [path.join(out, 'hooks', 'desk.mjs'), `--handler=${handler}`], {
    input: JSON.stringify({ session_id: 'main', cwd: proj, tool_use_id: `e${++nextId}`, ...input }), env, encoding: 'utf8',
  })
async function call(name: string, args: Record<string, unknown>) {
  const run = hook('pre-office', { hook_event_name: 'PreToolUse', tool_name: `mcp__ai-office__${name}`, tool_input: args })
  expect(run.status, run.stderr).toBe(0)
  const reply = await rpc('tools/call', { name, arguments: JSON.parse(run.stdout).hookSpecificOutput.updatedInput })
  return { text: reply.result.content[0].text as string, isError: Boolean(reply.result.isError) }
}

beforeAll(async () => {
  out = mkdtempSync(path.join(tmpdir(), 'codex bundle '))
  proj = mkdtempSync(path.join(tmpdir(), 'codex repo '))
  env = { ...process.env, AI_OFFICE_CODEX_DATA: path.join(out, 'data') }
  execFileSync(process.execPath, [path.join(pkg, 'scripts', 'bundle.mjs')], { env: { ...process.env, BUNDLE_OUT: out } })
  mkdirSync(path.join(proj, 'src'))
  writeFileSync(path.join(proj, 'package.json'), '{"name":"demo"}')
  server = spawn(process.execPath, [path.join(out, 'mcp', 'server.mjs')], { cwd: out, env })
  createInterface({ input: server.stdout }).on('line', (line) => {
    const m = JSON.parse(line)
    waiting.get(m.id)?.(m)
  })
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
}, 120_000)

afterAll(async () => {
  const exited = new Promise((resolve) => server.once('exit', resolve))
  server.kill()
  await exited
  for (const dir of [out, proj]) rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
})

describe('bundled desk', { timeout: 120_000 }, () => {
  it('lists the office tools', async () => {
    const names = (await rpc('tools/list', {})).result.tools.map((t: { name: string }) => t.name)
    for (const n of ['oficina_plan', 'oficina_dispatch', 'oficina_join', 'oficina_call', 'oficina_doctor', 'oficina_gate']) expect(names).toContain(n)
  })

  it('takes the project from the seal, not from the server cwd', async () => {
    const plan = await call('oficina_plan', { objective: 'o', cards: [card('Write src module', 'src')] })
    expect(plan.isError, plan.text).toBe(false)
    expect(existsSync(path.join(proj, '.oficina', 'state.json'))).toBe(true)
    expect(existsSync(path.join(out, '.oficina'))).toBe(false)
  })

  it('a hook that crashes on a guarded call exits 2 with a reason', () => {
    const run = spawnSync(process.execPath, [path.join(out, 'hooks', 'desk.mjs'), '--handler=pre-patch'], { input: 'not json', env, encoding: 'utf8' })
    expect(run.status).toBe(2)
    expect(run.stderr).toContain('AI-OFFICE')
  })
})
