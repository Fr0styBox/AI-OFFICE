import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const packageRoot = path.resolve(fileURLToPath(import.meta.url), '..', '..')
const cliEntry = path.join(packageRoot, 'dist', 'index.js')

// Every CLI run gets a throwaway home, so no test can touch the real one.
const fakeHome = await fs.mkdtemp(path.join(os.tmpdir(), 'aio-fakehome-'))
afterAll(() => fs.rm(fakeHome, { recursive: true, force: true }))

async function cli(args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const { stdout, stderr } = await run(process.execPath, [cliEntry, ...args], {
      cwd: packageRoot,
      env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, ...env },
    })
    return { stdout, stderr, code: 0 }
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; code?: number }
    return { stdout: e.stdout ?? '', stderr: e.stderr ?? '', code: e.code ?? 1 }
  }
}

beforeAll(async () => {
  try {
    await fs.access(cliEntry)
  } catch {
    // Use npx tsc which will find typescript from the root workspace
    await run('npx', ['tsc', '-p', 'tsconfig.build.json'], {
      cwd: packageRoot,
      timeout: 300_000,
      shell: true,
    })
  }
}, 300_000)

describe('CLI E2E (smoke)', () => {
  it('build compiles the CLI', async () => {
    await run('npx', ['tsc', '-p', 'tsconfig.build.json'], {
      cwd: packageRoot,
      timeout: 300_000,
      shell: true,
    })
    await expect(fs.access(cliEntry)).resolves.toBeUndefined()
  })

  it('help prints usage', async () => {
    const { stdout, code } = await cli(['--help'])
    expect(code).toBe(0)
    expect(stdout).toContain('AI-OFFICE')
  })

  it('version prints the version number', async () => {
    const { stdout, code } = await cli(['--version'])
    expect(code).toBe(0)
    expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('help lists only the installable platforms', async () => {
    const { stdout, code } = await cli(['--help'])
    expect(code).toBe(0)
    expect(stdout).toContain('opencode')
    expect(stdout).toContain('claude-code')
    expect(stdout).toContain('antigravity')
  })

  it('config --list shows antigravity and notes retired platforms', async () => {
    const { stdout, code } = await cli(['config', '--list'])
    expect(code).toBe(0)
    expect(stdout).toContain('antigravity')
    expect(stdout).toContain('proof-of-done')
  })

  it('install --platform antigravity copies the COMPLETE plugin into a temp workspace', async () => {
    const tmp = await fs.mkdtemp(path.join(packageRoot, '.tmp-agy-'))
    try {
      const { code, stdout } = await cli(['install', '--platform', 'antigravity', '--target', tmp, '--json'])
      expect(code).toBe(0)
      const dest = path.join(tmp, '.agents', 'plugins', 'ai-office')
      // Manifest + every component must be present.
      await expect(fs.access(path.join(dest, 'plugin.json'))).resolves.toBeUndefined()
      await expect(fs.access(path.join(dest, 'hooks.json'))).resolves.toBeUndefined()
      await expect(fs.access(path.join(dest, 'skills', 'ai-office', 'SKILL.md'))).resolves.toBeUndefined()
      await expect(fs.access(path.join(dest, 'rules', 'AGENTS.md'))).resolves.toBeUndefined()
      await expect(fs.access(path.join(dest, 'agents', 'reviewer.md'))).resolves.toBeUndefined()
      await expect(fs.access(path.join(dest, 'agents', 'ai-office-worker.md'))).resolves.toBeUndefined()
      await expect(fs.access(path.join(dest, 'hooks', 'desk.mjs'))).resolves.toBeUndefined()
      await expect(fs.access(path.join(dest, 'mcp', 'server.mjs'))).resolves.toBeUndefined()
      // The MCP server is started by absolute path: the host's cwd is not the plugin.
      const mcpFile = path.join(dest, 'mcp_config.json')
      const mcp = JSON.parse(await fs.readFile(mcpFile, 'utf-8'))
      expect(mcp.mcpServers.office.args).toEqual([path.join(dest, 'mcp', 'server.mjs')])

      // Reinstalling removes what an earlier version left behind.
      const stale = path.join(dest, 'scripts', 'verify.mjs')
      await fs.writeFile(stale, '// old')
      expect((await cli(['install', '--platform', 'antigravity', '--target', tmp, '--json'])).code).toBe(0)
      await expect(fs.access(stale)).rejects.toThrow()
      // The JSON result reports where it landed.
      const jsonLine = stdout.trim().split('\n').find((l) => l.startsWith('{'))
      expect(jsonLine).toBeDefined()
      expect(JSON.parse(jsonLine!).installedTo).toContain(path.join('.agents', 'plugins', 'ai-office'))
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  })

  it('install --platform codex copies the COMPLETE plugin and wires the marketplace', async () => {
    const tmp = await fs.mkdtemp(path.join(packageRoot, '.tmp-cdx-'))
    try {
      const { code, stdout } = await cli(['install', '--platform', 'codex', '--target', tmp, '--json'])
      expect(code).toBe(0)
      const dest = path.join(tmp, '.codex', 'plugins', 'ai-office')
      // Official Codex layout: manifest overlay + skills + hooks (no ghost CLI commands).
      await expect(fs.access(path.join(dest, '.codex-plugin', 'plugin.json'))).resolves.toBeUndefined()
      await expect(fs.access(path.join(dest, 'skills', 'ai-office', 'SKILL.md'))).resolves.toBeUndefined()
      await expect(fs.access(path.join(dest, 'hooks', 'hooks.json'))).resolves.toBeUndefined()
      await expect(fs.access(path.join(dest, 'hooks', 'desk.mjs'))).resolves.toBeUndefined()
      // Without these the MCP server and the agents are not there.
      await expect(fs.access(path.join(dest, '.mcp.json'))).resolves.toBeUndefined()
      await expect(fs.access(path.join(dest, 'mcp'))).resolves.toBeUndefined()
      const agents = await fs.readdir(path.join(tmp, '.codex', 'agents'))
      expect(agents.some((f) => f.startsWith('ai-office-') && f.endsWith('.toml'))).toBe(true)
      // Personal/repo marketplace entry so the Codex plugin browser discovers it.
      const marketplace = JSON.parse(
        await fs.readFile(path.join(tmp, '.agents', 'plugins', 'marketplace.json'), 'utf-8'),
      )
      const entry = marketplace.plugins.find((p: { name: string }) => p.name === 'ai-office')
      expect(entry).toBeDefined()
      expect(entry.source.path).toBe('./.codex/plugins/ai-office')
      expect(entry.policy.installation).toBe('AVAILABLE')
      expect(entry.interface.displayName).toBe('AI-OFFICE')
      // --json: stdout is a single pure JSON line.
      const jsonLine = stdout.trim().split('\n').find((l) => l.startsWith('{'))
      expect(jsonLine).toBeDefined()
      expect(stdout.trim().split('\n').length).toBe(1)
      expect(JSON.parse(jsonLine!).installedTo).toContain(path.join('.codex', 'plugins', 'ai-office'))
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  })

  it('install antigravity treats the expanded home directory as global', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'aio-home-'))
    const { code, stderr } = await cli(['install', '--platform', 'antigravity', '--target', home, '--json'], { HOME: home, USERPROFILE: home })
    expect(code, stderr).toBe(0)
    await expect(fs.access(path.join(home, '.gemini', 'config', 'plugins', 'ai-office', 'plugin.json'))).resolves.toBeUndefined()
    await fs.rm(home, { recursive: true, force: true })
  })

  it('install claude-code copies a complete plugin and marketplace', async () => {
    const target = await fs.mkdtemp(path.join(os.tmpdir(), 'aio-cc-'))
    const { code, stderr } = await cli(['install', '--platform', 'claude-code', '--target', target, '--json'])
    expect(code, stderr).toBe(0)
    const root = path.join(target, '.claude', 'plugins', 'ai-office-marketplace')
    for (const file of ['.claude-plugin/marketplace.json', 'ai-office/.claude-plugin/plugin.json', 'ai-office/hooks/office.mjs', 'ai-office/commands/run.md']) {
      await expect(fs.access(path.join(root, file))).resolves.toBeUndefined()
    }
    await fs.rm(target, { recursive: true, force: true })
  })

  it('install --platform gemini is retired with a clear error', async () => {
    const { code, stderr } = await cli(['install', '--platform', 'gemini', '--json'])
    expect(code).toBe(1)
    expect(stderr).toContain('retirado')
    expect(stderr).toContain('proof-of-done')
  })

  it('install --platform cursor is retired with a clear error', async () => {
    const { code, stderr } = await cli(['install', '--platform', 'cursor', '--json'])
    expect(code).toBe(1)
    expect(stderr).toContain('retirado')
  })

  it('install --platform grok is retired with a clear error', async () => {
    const { code, stderr } = await cli(['install', '--platform', 'grok', '--json'])
    expect(code).toBe(1)
    expect(stderr).toContain('retirado')
  })
})

describe('install safety and --target handling', () => {
  const tmpDir = () => fs.mkdtemp(path.join(os.tmpdir(), 'aio-t-'))
  const marketplaceOf = (dir: string) => path.join(dir, '.agents', 'plugins', 'marketplace.json')

  it('codex keeps other plugins and the marketplace name, and prints next steps', async () => {
    const dir = await tmpDir()
    await fs.mkdir(path.dirname(marketplaceOf(dir)), { recursive: true })
    await fs.writeFile(marketplaceOf(dir), '\uFEFF' + JSON.stringify({ name: 'mine', plugins: [{ name: 'other' }] }))
    const { code, stdout, stderr } = await cli(['install', '--platform', 'codex', '--target', dir])
    expect(code, stderr).toBe(0)
    const written = JSON.parse(await fs.readFile(marketplaceOf(dir), 'utf-8'))
    expect(written.name).toBe('mine')
    expect(written.plugins.map((p: { name: string }) => p.name)).toEqual(['other', 'ai-office'])
    expect(stdout).toContain('codex plugin add ai-office@mine')
    expect(stdout).toContain('/hooks')
    await fs.rm(dir, { recursive: true, force: true })
  })

  it.each([
    ['unparseable', '{ "plugins": [,'],
    ['without a plugins array', '{ "name": "mine" }'],
  ])('codex refuses to overwrite a marketplace that is %s', async (_label, content) => {
    const dir = await tmpDir()
    await fs.mkdir(path.dirname(marketplaceOf(dir)), { recursive: true })
    await fs.writeFile(marketplaceOf(dir), content)
    const { code, stderr } = await cli(['install', '--platform', 'codex', '--target', dir, '--json'])
    expect(code).toBe(1)
    expect(stderr).toContain(marketplaceOf(dir))
    expect(await fs.readFile(marketplaceOf(dir), 'utf-8')).toBe(content)
    await expect(fs.access(path.join(dir, '.codex'))).rejects.toThrow()
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('expands ~/x to a directory under home, not to the global install', async () => {
    for (const [platform, installed] of [['codex', '.codex'], ['antigravity', '.agents']] as const) {
      const { code, stderr } = await cli(['install', '--platform', platform, '--target', `~/proj-${platform}`, '--json'])
      expect(code, stderr).toBe(0)
      await expect(fs.access(path.join(fakeHome, `proj-${platform}`, installed, 'plugins', 'ai-office'))).resolves.toBeUndefined()
    }
  })

  it('opencode --target <dir> writes .opencode/ with its own package.json', async () => {
    const dir = await tmpDir()
    const { code, stderr } = await cli(['install', '--platform', 'opencode', '--target', dir, '--json'])
    expect(code, stderr).toBe(0)
    await expect(fs.access(path.join(dir, '.opencode', 'plugins', 'oficina.js'))).resolves.toBeUndefined()
    const manifest = path.join(dir, '.opencode', 'package.json')
    const version = (await cli(['--version'])).stdout.trim()
    const pins = { 'ai-office-core': version, 'ai-office-host-opencode': version }
    expect(JSON.parse(await fs.readFile(manifest, 'utf-8'))).toEqual({ private: true, dependencies: pins })
    // What the user had is kept, and the previous file stays as a backup.
    const mine = '{"name":"keep","dependencies":{"other":"^1.0.0","ai-office-core":"^5.0.0"}}'
    await fs.writeFile(manifest, mine)
    await cli(['install', '--platform', 'opencode', '--target', dir, '--json'])
    expect(JSON.parse(await fs.readFile(manifest, 'utf-8'))).toEqual({ name: 'keep', dependencies: { other: '^1.0.0', ...pins } })
    expect(await fs.readFile(`${manifest}.bak`, 'utf-8')).toBe(mine)
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('opencode backs up the previous entry, and installing again changes nothing', async () => {
    const dir = await tmpDir()
    const entry = path.join(dir, '.opencode', 'plugins', 'oficina.js')
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(entry, '// my old wrapper\n')
    const args = ['install', '--platform', 'opencode', '--target', dir, '--json']
    const snapshot = async () => {
      const root = path.join(dir, '.opencode')
      const files = (await fs.readdir(root, { recursive: true })).sort()
      return Promise.all(files.map(async (f) => {
        const stat = await fs.stat(path.join(root, f))
        return stat.isFile() ? `${f} ${stat.mtimeMs} ${await fs.readFile(path.join(root, f), 'utf-8')}` : f
      }))
    }
    expect((await cli(args)).code).toBe(0)
    expect(await fs.readFile(`${entry}.bak`, 'utf-8')).toBe('// my old wrapper\n')
    const first = await snapshot()
    expect((await cli(args)).code).toBe(0)
    expect(await snapshot()).toEqual(first)
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('opencode refuses a package.json it cannot read, changing nothing', async () => {
    const dir = await tmpDir()
    const manifest = path.join(dir, '.opencode', 'package.json')
    await fs.mkdir(path.dirname(manifest), { recursive: true })
    await fs.writeFile(manifest, '{ nope')
    const { code, stderr } = await cli(['install', '--platform', 'opencode', '--target', dir, '--json'])
    expect(code).toBe(1)
    expect(stderr).toContain(manifest)
    expect(await fs.readFile(manifest, 'utf-8')).toBe('{ nope')
    await expect(fs.access(path.join(dir, '.opencode', 'plugins', 'oficina.js'))).rejects.toThrow()
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('doctor compares the installed versions with the CLI', async () => {
    const dir = await tmpDir()
    await cli(['install', '--platform', 'opencode', '--target', dir, '--json'])
    const version = (await cli(['--version'])).stdout.trim()
    const installed = async (name: string, v: string) => {
      const at = path.join(dir, '.opencode', 'node_modules', name)
      await fs.mkdir(at, { recursive: true })
      await fs.writeFile(path.join(at, 'package.json'), JSON.stringify({ name, version: v }))
    }
    const doctor = () => cli(['doctor', '--target', dir, '--json'])
    await installed('ai-office-core', version)
    await installed('ai-office-host-opencode', '0.0.1')
    const stale = await doctor()
    expect(stale.code).toBe(1)
    expect(JSON.parse(stale.stdout).findings).toEqual([{ item: 'ai-office-host-opencode', expected: version, found: '0.0.1' }])
    await installed('ai-office-host-opencode', version)
    expect((await doctor()).code).toBe(0)
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('opencode without --target (or with ~) installs in ~/.config/opencode', async () => {
    for (const args of [[], ['--target', '~']]) {
      const home = await tmpDir()
      const { code, stderr } = await cli(['install', '--platform', 'opencode', ...args, '--json'], { HOME: home, USERPROFILE: home })
      expect(code, stderr).toBe(0)
      await expect(fs.access(path.join(home, '.config', 'opencode', 'plugins', 'oficina.js'))).resolves.toBeUndefined()
      await fs.rm(home, { recursive: true, force: true })
    }
  })

  it('the generated OpenCode entry only re-exports the plugin of the package', async () => {
    const dir = await fs.mkdtemp(path.join(fakeHome, 'proj-'))
    await cli(['install', '--platform', 'opencode', '--target', dir, '--json'])
    const entry = path.join(dir, '.opencode', 'plugins', 'oficina.js')
    const code = (await fs.readFile(entry, 'utf-8')).split('\n').filter((l) => l && !l.startsWith('//'))
    expect(code).toEqual(["export { default } from 'ai-office-host-opencode/v2';"])

    // And it loads: whatever the package exports is the plugin.
    const at = path.join(dir, '.opencode', 'node_modules', 'ai-office-host-opencode')
    await fs.mkdir(at, { recursive: true })
    await fs.writeFile(
      path.join(at, 'package.json'),
      JSON.stringify({ name: 'ai-office-host-opencode', type: 'module', exports: { './v2': './v2.js' } }),
    )
    await fs.writeFile(path.join(at, 'v2.js'), "export default { id: 'oficina' }")
    await fs.writeFile(path.join(dir, '.opencode', 'package.json'), '{"type":"module"}')
    const probe = `console.log((await import(${JSON.stringify(pathToFileURL(entry).href)})).default.id)`
    const { stdout } = await run(process.execPath, ['--input-type=module', '-e', probe])
    expect(stdout.trim()).toBe('oficina')
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('config prints the install locations without --list', async () => {
    const { code, stdout } = await cli(['config'])
    expect(code).toBe(0)
    expect(stdout).toContain('antigravity')
  })
})
