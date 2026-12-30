// X8: defects 1-5 of docs/plan/03-codex.md, one test each.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, chmodSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CodexAdapter } from '../src/CodexAdapter.js'

const FAKE = `
const fs = require('node:fs')
fs.appendFileSync('argv.log', JSON.stringify(process.argv.slice(2)) + '\\n')
const out = (e) => process.stdout.write(JSON.stringify(e) + '\\n')
out({ type: 'thread.started', thread_id: 'thread-7' })
setTimeout(() => {
  out({ type: 'item.completed', item: { type: 'agent_message', text: 'done' } })
  out({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })
}, Number(process.env.FAKE_CODEX_DELAY || 0))
`
const dirs: string[] = []
const tmp = () => { const d = mkdtempSync(path.join(tmpdir(), 'codex x8 ')); dirs.push(d); return d }
const savedPath = process.env.PATH
let project: string
let adapter: CodexAdapter

beforeEach(async () => {
  const bin = tmp()
  if (process.platform === 'win32') {
    const lib = path.join(bin, 'node_modules', 'codex')
    mkdirSync(lib, { recursive: true })
    writeFileSync(path.join(lib, 'codex.js'), FAKE)
    writeFileSync(path.join(bin, 'codex.cmd'), '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\codex\\codex.js" %*\r\n')
  } else {
    writeFileSync(path.join(bin, 'codex'), `#!${process.execPath}\n${FAKE}`)
    chmodSync(path.join(bin, 'codex'), 0o755)
  }
  process.env.PATH = `${bin}${path.delimiter}${savedPath}`
  project = tmp()
  adapter = new CodexAdapter()
  await adapter.initialize({ projectRoot: project })
})
afterEach(async () => {
  await adapter.shutdown()
  process.env.PATH = savedPath
  delete process.env.FAKE_CODEX_DELAY
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
})

describe('CodexAdapter defects', () => {
  it('1: a child session has its own id and does not overwrite its parent', async () => {
    const parent = await adapter.createSession({ title: 'p' })
    const child = await adapter.createSession({ title: 'c', parentID: parent.id })
    expect(child.id).not.toBe(parent.id)
    expect(child.parentID).toBe(parent.id)
  })

  it('2: spawnSubagent returns before the run ends, and parallel runs are limited', async () => {
    process.env.FAKE_CODEX_DELAY = '2500'
    const spawn = () => adapter.spawnSubagent({ name: 'a', description: 'd', systemPrompt: '', prompt: 'p', parentSessionId: 'x' })
    const started = Date.now()
    const first = await spawn()
    await spawn()
    expect(Date.now() - started).toBeLessThan(2000)
    await expect(spawn()).rejects.toThrow(/limit/i)
    expect((await adapter.getSubagentResult(first.sessionId)).success).toBe(true)
  })

  it('3: a second prompt resumes the same Codex thread', async () => {
    const session = await adapter.createSession({ title: 's' })
    await adapter.promptSession(session.id, 'one')
    await adapter.promptSession(session.id, 'two')
    const calls = readFileSync(path.join(project, 'argv.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as string[])
    expect(calls[0]).not.toContain('resume')
    expect(calls[1]!.slice(-4)).toEqual(['resume', 'thread-7', '--', 'two'])
  })

  it('4: a link inside the project that points outside is refused', async () => {
    const outside = tmp()
    writeFileSync(path.join(outside, 'secret.txt'), 's')
    symlinkSync(outside, path.join(project, 'link'), 'junction')
    await expect(adapter.readFile('link/secret.txt')).rejects.toThrow()
    await expect(adapter.writeFile('link/new.txt', 'x')).rejects.toThrow()
    expect((await adapter.checkScope('link/secret.txt', 'write')).allowed).toBe(false)
  })

  it('5: execCommand is killed after its timeout', async () => {
    const quick = new CodexAdapter({ execTimeoutMs: 500 })
    await quick.initialize({ projectRoot: project })
    const result = await quick.execCommand(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'])
    expect(result.timedOut).toBe(true)
    expect(result.exitCode).not.toBe(0)
  }, 15_000)
})
