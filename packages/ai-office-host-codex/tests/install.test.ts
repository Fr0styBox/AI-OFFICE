// X7: what the installer has to copy, inside temporary directories only.
import { describe, it, expect, afterEach } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLUGIN_ITEMS, agentsDir, installAgents, uninstallAgents } from '../src/install.js'

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dirs: string[] = []
const tmp = () => { const d = mkdtempSync(path.join(tmpdir(), 'codex install ')); dirs.push(d); return d }
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }) })

describe('plugin package', () => {
  it('lists every item the plugin needs, all present and published', () => {
    const { files } = JSON.parse(readFileSync(path.join(pkg, 'package.json'), 'utf8'))
    for (const item of PLUGIN_ITEMS) {
      expect(files, item).toContain(item)
      expect(existsSync(path.join(pkg, item)), item).toBe(true)
    }
    expect(PLUGIN_ITEMS).toEqual(expect.arrayContaining(['.codex-plugin', '.mcp.json', 'mcp', 'hooks', 'skills', 'agents']))
    expect(JSON.parse(readFileSync(path.join(pkg, '.codex-plugin', 'plugin.json'), 'utf8')).mcpServers).toBe('./.mcp.json')
  })

  it('declares one handler per required event, blocking on failure where it guards', () => {
    const { hooks } = JSON.parse(readFileSync(path.join(pkg, 'hooks', 'hooks.json'), 'utf8'))
    const all = Object.values(hooks).flat().flatMap((g: any) => g.hooks) as any[]
    const ids = all.map((h) => /--handler=([\w-]+)/.exec(h.command)![1])
    expect(ids.sort()).toEqual(['post-tool', 'pre-office', 'pre-patch', 'pre-shell', 'pre-spawn', 'session-start', 'stop', 'subagent-start', 'subagent-stop'])
    for (const h of all) expect(h.onFailure === 'block', h.command).toBe(h.command.includes('=pre-'))
  })
})

describe('agent templates', () => {
  it('goes to CODEX_HOME or ~/.codex for --target ~, and into the repo otherwise', () => {
    const home = tmp()
    expect(agentsDir(home, { home, env: {} })).toBe(path.join(home, '.codex', 'agents'))
    expect(agentsDir(home, { home, env: { CODEX_HOME: path.join(home, 'ch') } })).toBe(path.join(home, 'ch', 'agents'))
    const repo = tmp()
    expect(agentsDir(repo, { home, env: { CODEX_HOME: 'x' } })).toBe(path.join(repo, '.codex', 'agents'))
  })

  it('installs, is idempotent, keeps user files and removes only its own', async () => {
    const dest = path.join(tmp(), 'with space', 'agents')
    const first = await installAgents(pkg, dest)
    expect(first.written).toHaveLength(2)
    expect((await installAgents(pkg, dest)).skipped).toEqual([])
    const worker = path.join(dest, 'ai-office-worker.toml')
    expect(readFileSync(worker, 'utf8')).toContain('developer_instructions')
    writeFileSync(worker, 'mine')
    writeFileSync(path.join(dest, 'other.toml'), 'o')
    expect((await installAgents(pkg, dest)).skipped).toEqual([worker])
    expect((await uninstallAgents(dest)).removed).toEqual([path.join(dest, 'ai-office-reviewer.toml')])
    expect(readFileSync(worker, 'utf8')).toBe('mine')
    expect(existsSync(path.join(dest, 'other.toml'))).toBe(true)
  })
})
