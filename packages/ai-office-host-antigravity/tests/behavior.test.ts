// Behaviour checks against a FAKE agy executable.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { AntigravityAdapter } from '../src/AntigravityAdapter.js'

const tmpDirs: string[] = []
function tmp(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'agy fake '))
  tmpDirs.push(dir)
  return dir
}

// Writes its argv to argv.json, then prints whatever FAKE_AGY_OUT holds.
const FAKE = `
const fs = require('node:fs')
fs.writeFileSync('argv.json', JSON.stringify(process.argv.slice(2)))
process.stdout.write(process.env.FAKE_AGY_OUT || '')
process.stderr.write(process.env.FAKE_AGY_ERR || '')
process.exitCode = Number(process.env.FAKE_AGY_EXIT || 0)
`

let project: string
let adapter: AntigravityAdapter

beforeEach(async () => {
  project = tmp()
  const fake = path.join(tmp(), 'agy.cjs')
  writeFileSync(fake, FAKE)
  adapter = new AntigravityAdapter({ command: process.execPath, prefixArgs: [fake] })
  await adapter.initialize({ projectRoot: project })
})
afterEach(() => {
  delete process.env.FAKE_AGY_OUT
  delete process.env.FAKE_AGY_ERR
  delete process.env.FAKE_AGY_EXIT
  while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true })
})

async function prompt(text = 'p', systemPrompt?: string) {
  const session = await adapter.createSession({ title: 's' })
  return adapter.promptSession(session.id, text, { systemPrompt })
}

describe('agy invocation', () => {
  it('uses -p <prompt> --output-format json and prepends the system prompt', async () => {
    process.env.FAKE_AGY_OUT = JSON.stringify({ status: 'SUCCESS', response: 'ok', usage: { input_tokens: 2, output_tokens: 3, total_tokens: 9 } })
    const result = await prompt('do it & echo x', 'be brief')
    expect(result).toMatchObject({ status: 'active', text: 'ok', usage: { input: 2, output: 3, total: 9 } })
    expect(JSON.parse(readFileSync(path.join(project, 'argv.json'), 'utf-8')))
      .toEqual(['-p', 'be brief\n\ndo it & echo x', '--output-format', 'json'])
  })

  it.each([
    ['an ERROR envelope with exit 0', JSON.stringify({ status: 'ERROR', response: '', error: 'quota exhausted' }), '0', 'quota exhausted'],
    ['a non-SUCCESS status', JSON.stringify({ status: 'WAITING', response: 'half' }), '0', 'WAITING'],
    ['empty stdout', '', '0', 'no output'],
    ['non-JSON stdout', 'Please sign in', '0', 'not a JSON envelope'],
    ['a non-zero exit', JSON.stringify({ status: 'SUCCESS', response: 'x' }), '1', 'exit code 1'],
  ])('fails on %s', async (_name, out, exit, message) => {
    process.env.FAKE_AGY_OUT = out
    process.env.FAKE_AGY_EXIT = exit
    const result = await prompt()
    expect(result.status).toBe('failed')
    expect(result.error).toContain(message)
  })

  it('reports subagent success truthfully', async () => {
    const config = { name: 'a', description: 'd', systemPrompt: 'sp', prompt: 'p', parentSessionId: 'x' }
    process.env.FAKE_AGY_OUT = JSON.stringify({ status: 'ERROR', error: 'boom' })
    const bad = await adapter.spawnSubagent(config)
    expect((await adapter.getSubagentResult(bad.sessionId)).success).toBe(false)
    process.env.FAKE_AGY_OUT = JSON.stringify({ status: 'SUCCESS', response: 'ok' })
    const good = await adapter.spawnSubagent(config)
    expect((await adapter.getSubagentResult(good.sessionId)).success).toBe(true)
  })

  // Headless mode denies what needs approval and still exits 0 with SUCCESS (B4).
  it.each([
    'Permission denied for tool write_file',
    'warning: run_command requires approval and was denied in headless mode',
  ])('fails when stderr reports a denied permission: %s', async (warning) => {
    process.env.FAKE_AGY_OUT = JSON.stringify({ status: 'SUCCESS', response: 'done' })
    process.env.FAKE_AGY_ERR = warning
    const result = await prompt()
    expect(result.status).toBe('failed')
    expect(result.error).toContain('denied')
  })

  it.each(['CANCELED', 'INTERRUPTED', 'INVALID', 'RUNNING'])('fails on status %s', async (status) => {
    process.env.FAKE_AGY_OUT = JSON.stringify({ status })
    expect((await prompt()).status).toBe('failed')
  })

  it('returns the final status of a subagent (B3)', async () => {
    const config = { name: 'a', description: 'd', systemPrompt: 'sp', prompt: 'p', parentSessionId: 'x' }
    process.env.FAKE_AGY_OUT = JSON.stringify({ status: 'SUCCESS', response: 'ok' })
    expect((await adapter.spawnSubagent(config)).status).toBe('completed')
    process.env.FAKE_AGY_OUT = JSON.stringify({ status: 'ERROR', error: 'boom' })
    expect((await adapter.spawnSubagent(config)).status).toBe('failed')
  })

  it('returns a failed result when the binary is missing', async () => {
    adapter = new AntigravityAdapter({ command: path.join(project, 'no-such-agy') })
    await adapter.initialize({ projectRoot: project })
    const result = await prompt()
    expect(result.status).toBe('failed')
    expect(result.error).toContain('Could not start Antigravity')
  })

  it('blocks .git paths with either separator', async () => {
    for (const p of ['C:\\repo\\.git\\config', '/repo/.git/config']) {
      expect((await adapter.checkScope(p, 'write')).allowed).toBe(false)
    }
    expect((await adapter.checkScope('C:\\repo\\.github\\ci.yml', 'write')).allowed).toBe(true)
  })
})
