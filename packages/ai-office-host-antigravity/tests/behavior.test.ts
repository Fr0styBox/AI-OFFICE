// Behaviour checks against a FAKE agy executable and fake Stop events.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync,readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { AntigravityAdapter } from '../src/AntigravityAdapter.js'

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const verifyScript = path.join(pkgDir, 'scripts', 'verify.mjs')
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

describe('Stop hook with a real-shaped event', () => {
  function office(state: unknown): string {
    const dir = tmp()
    mkdirSync(path.join(dir, '.oficina'))
    writeFileSync(path.join(dir, '.oficina', 'state.json'), JSON.stringify(state))
    return dir
  }
  /** The hook runs from the plugin root, never from the workspace. */
  function stop(workspace: string, extra: Record<string, unknown> = {}) {
    const event = { workspacePaths: [workspace], executionNum: 0, terminationReason: 'NO_TOOL_CALL', fullyIdle: true, ...extra }
    const r = spawnSync(process.execPath, [verifyScript], { cwd: tmp(), input: JSON.stringify(event), encoding: 'utf-8' })
    expect(r.status).toBe(0)
    return JSON.parse(r.stdout)
  }
  const card = (state: string, result: string | null = null) => ({ cards: { 'T-01': { state, result } } })

  it('finds the office of a monorepo through intermediate project markers', () => {
    const root = office(card('in_progress'))
    let dir = root
    // Deeper than any fixed number of levels, with a package and a repository on the way.
    for (const name of ['apps', 'web', 'src', 'features', 'cart', 'ui', 'list', 'row', 'cell', 'icon']) {
      dir = path.join(dir, name)
      mkdirSync(dir)
      writeFileSync(path.join(dir, 'package.json'), '{}')
      mkdirSync(path.join(dir, '.git'))
    }
    expect(stop(dir).decision).toBe('continue')
  })

  it('runs as installed: copied alone, with no node_modules', () => {
    const script = path.join(tmp(), 'verify.mjs')
    copyFileSync(verifyScript, script)
    const event = { workspacePaths: [office(card('in_progress'))], executionNum: 0 }
    const r = spawnSync(process.execPath, [script], { cwd: tmp(), input: JSON.stringify(event), encoding: 'utf-8' })
    expect(r.status, r.stderr).toBe(0)
    expect(JSON.parse(r.stdout).decision).toBe('continue')
  })

  it.each([
    ['in_progress', null],
    ['rework', 'RECHAZADO (1): tests fail'],
    ['review', null],
    ['review', 'RECHAZADO (1): old verdict'],
  ])('continues on %s (result %s)', (state, result) => {
    const out = stop(office(card(state, result)))
    expect(out.decision).toBe('continue')
    expect(out.reason).toContain('T-01')
  })

  it('allows an approved review and a done card', () => {
    expect(stop(office(card('review', 'APROBADO: fine')))).toEqual({})
    expect(stop(office(card('done', 'APROBADO: fine')))).toEqual({})
  })

  it('guards against loops', () => {
    const root = office(card('in_progress'))
    expect(stop(root, { executionNum: 3 })).toEqual({})
    expect(stop(root, { executionNum: undefined, continuationActive: true })).toEqual({})
    expect(stop(root, { terminationReason: 'USER_CANCELED' })).toEqual({})
    expect(stop(root, { error: 'model error' })).toEqual({})
    expect(stop(office({ status: 'paused', ...card('in_progress') }))).toEqual({})
  })
})
