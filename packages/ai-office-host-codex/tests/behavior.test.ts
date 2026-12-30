// Behaviour checks against a FAKE codex executable (the real CLI is not needed).
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { spawnSync, execSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { CodexAdapter } from '../src/CodexAdapter.js'
import { resolveCodexCommand } from '../src/resolveCodex.js'

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmpDirs: string[] = []
function tmp(prefix = 'codex fake '): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

const FAKE = `
const fs = require('node:fs')
fs.writeFileSync('argv.json', JSON.stringify(process.argv.slice(2)))
const out = (e) => process.stdout.write(JSON.stringify(e) + '\\n')
const mode = process.env.FAKE_CODEX_MODE
if (mode === 'nogit') {
  process.stderr.write('Not inside a trusted directory and --skip-git-repo-check was not specified.\\n')
  process.exit(1)
}
out({ type: 'thread.started', thread_id: 't' })
if (mode === 'turnfailed') {
  out({ type: 'turn.failed', error: { message: 'model is not available' } })
} else {
  out({ type: 'error', message: 'stream disconnected, retrying' })
  out({ type: 'item.completed', item: { type: 'reasoning', text: 'thinking' } })
  out({ type: 'item.completed', item: { type: 'agent_message', text: 'done' } })
  out({ type: 'item.completed', item: { type: 'error', message: 'non fatal' } })
  out({ type: 'turn.completed', usage: { input_tokens: 4, output_tokens: 6 } })
}
`

/** Install a fake `codex` the way npm would on this platform. */
function installFake(dir: string): void {
  if (process.platform === 'win32') {
    const bin = path.join(dir, 'node_modules', '@openai', 'codex', 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(path.join(bin, 'codex.js'), FAKE)
    writeFileSync(path.join(dir, 'codex.cmd'), npmShim())
  } else {
    const file = path.join(dir, 'codex')
    writeFileSync(file, `#!${process.execPath}\n${FAKE}`)
    chmodSync(file, 0o755)
  }
}
function npmShim(): string {
  return [
    '@ECHO off', 'SETLOCAL', 'CALL :find_dp0',
    'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', ')',
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*', '',
  ].join('\r\n')
}

const savedPath = process.env.PATH
let project: string
let adapter: CodexAdapter

beforeEach(async () => {
  const bin = tmp()
  installFake(bin)
  process.env.PATH = `${bin}${path.delimiter}${savedPath}`
  project = tmp()
  adapter = new CodexAdapter()
  await adapter.initialize({ projectRoot: project })
})
afterEach(() => {
  process.env.PATH = savedPath
  delete process.env.FAKE_CODEX_MODE
  while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true })
})

const argv = (): string[] => JSON.parse(readFileSync(path.join(project, 'argv.json'), 'utf-8'))

describe('codex exec invocation', () => {
  it('runs the installed shim, keeps a hostile prompt as one argument after --, and passes no --model', async () => {
    const prompt = '--help & echo pwned > pwned.txt | "%PATH%" $(x)\nsecond line'
    const session = await adapter.createSession({ title: 's' })
    const result = await adapter.promptSession(session.id, prompt)
    expect(result).toMatchObject({ status: 'active', text: 'done' })
    expect(result.usage).toEqual({ input: 4, output: 6, total: 10 })
    expect(argv()).toEqual(['exec', '--json', '--sandbox', 'workspace-write', '--', prompt])
  })

  it('passes --model only when the caller set one', async () => {
    const session = await adapter.createSession({ title: 's', model: { id: 'some-model', provider: 'openai' } })
    await adapter.promptSession(session.id, 'p')
    expect(argv().join(' ')).toContain('--model some-model')
  })

  it('reports turn.failed as a failure even with exit code 0', async () => {
    process.env.FAKE_CODEX_MODE = 'turnfailed'
    const sub = await adapter.spawnSubagent({ name: 'a', description: 'd', systemPrompt: '', prompt: 'p', parentSessionId: 'x' })
    expect((await adapter.getSubagentResult(sub.sessionId)).success).toBe(false)
    const result = await adapter.promptSession(sub.sessionId, 'again')
    expect(result.status).toBe('failed')
    expect(result.error).toContain('model is not available')
  })

  it('marks a successful subagent as successful and an unknown one as not', async () => {
    const sub = await adapter.spawnSubagent({ name: 'a', description: 'd', systemPrompt: 'be brief', prompt: 'p', parentSessionId: 'x' })
    expect((await adapter.getSubagentResult(sub.sessionId)).success).toBe(true)
    expect(argv().join(' ')).toContain('developer_instructions="be brief"')
    expect((await adapter.getSubagentResult('nope')).success).toBe(false)
  })

  it('explains the Git repository requirement', async () => {
    process.env.FAKE_CODEX_MODE = 'nogit'
    const session = await adapter.createSession({ title: 's' })
    const result = await adapter.promptSession(session.id, 'p')
    expect(result.status).toBe('failed')
    expect(result.error).toContain('only runs inside a Git repository')
  })

  it('returns a failed result when the working directory or binary is missing', async () => {
    const session = await adapter.createSession({ title: 's', cwd: path.join(project, 'missing') })
    const result = await adapter.promptSession(session.id, 'p')
    expect(result.status).toBe('failed')
    expect(result.error).toContain('Could not start Codex')
  })
})

describe('resolveCodexCommand (Windows rules)', () => {
  it('reads the JavaScript target out of an npm shim', () => {
    const dir = tmp()
    const script = path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
    mkdirSync(path.dirname(script), { recursive: true })
    writeFileSync(script, '')
    writeFileSync(path.join(dir, 'codex.cmd'), npmShim())
    expect(resolveCodexCommand({ Path: dir }, 'win32').prefixArgs).toEqual([script])
  })

  it('prefers a native codex.exe', () => {
    const dir = tmp()
    writeFileSync(path.join(dir, 'codex.exe'), '')
    expect(resolveCodexCommand({ PATH: dir }, 'win32')).toEqual({ command: path.join(dir, 'codex.exe'), prefixArgs: [] })
  })

  it('refuses a shim it cannot read instead of using a shell', () => {
    const dir = tmp()
    writeFileSync(path.join(dir, 'codex.cmd'), '@echo hello')
    expect(() => resolveCodexCommand({ PATH: dir }, 'win32')).toThrow(/without a shell/)
  })
})

describe('plugin hooks', () => {
  it('SessionStart emits the Codex output schema and reads event.cwd', () => {
    mkdirSync(path.join(project, '.oficina'))
    writeFileSync(path.join(project, '.oficina', 'state.json'), JSON.stringify({ runId: 'run-9', cards: {} }))
    const r = spawnSync(process.execPath, [path.join(pkgDir, 'hooks', 'desk.mjs'), '--handler=session-start'], {
      cwd: tmp(), input: JSON.stringify({ cwd: project, hook_event_name: 'SessionStart', session_id: 's' }), encoding: 'utf-8',
      env: { ...process.env, AI_OFFICE_CODEX_DATA: tmp() },
    })
    const out = JSON.parse(r.stdout)
    expect(Object.keys(out)).toEqual(['hookSpecificOutput'])
    expect(out.hookSpecificOutput.hookEventName).toBe('SessionStart')
    expect(out.hookSpecificOutput.additionalContext).toContain('run-9')
  })

  it('the hooks.json command works from a plugin root containing spaces', () => {
    const root = path.join(tmp(), 'plugin root')
    cpSync(path.join(pkgDir, 'hooks'), path.join(root, 'hooks'), { recursive: true })
    const config = JSON.parse(readFileSync(path.join(root, 'hooks', 'hooks.json'), 'utf-8'))
    // Codex substitutes ${PLUGIN_ROOT} textually and runs the string through the shell.
    const command: string = config.hooks.SessionStart[0].hooks[0].command.replace('${PLUGIN_ROOT}', root)
    const env = { ...process.env, AI_OFFICE_CODEX_DATA: tmp() }
    expect(() => execSync(command, { input: JSON.stringify({ cwd: tmp(), session_id: 's' }), env, stdio: ['pipe', 'pipe', 'pipe'] })).not.toThrow()
  })
})
