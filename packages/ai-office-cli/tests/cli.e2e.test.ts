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
      await expect(fs.access(path.join(dest, 'scripts', 'session_start.mjs'))).resolves.toBeUndefined()
      await expect(fs.access(path.join(dest, 'scripts', 'verify.mjs'))).resolves.toBeUndefined()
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
      await expect(fs.access(path.join(dest, 'hooks', 'session_start.mjs'))).resolves.toBeUndefined()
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
    expect(JSON.parse(await fs.readFile(manifest, 'utf-8'))).toEqual({ private: true })
    await fs.writeFile(manifest, '{"name":"keep"}')
    await cli(['install', '--platform', 'opencode', '--target', dir, '--json'])
    expect(await fs.readFile(manifest, 'utf-8')).toBe('{"name":"keep"}')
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

  it('the generated OpenCode entry only initializes the office where a run exists', async () => {
    // Inside the fake home, so the upward search cannot reach the real one.
    const dir = await fs.mkdtemp(path.join(fakeHome, 'proj-'))
    await cli(['install', '--platform', 'opencode', '--target', dir, '--json'])
    const stubs = path.join(dir, '.opencode', 'node_modules')
    const stub = async (name: string, code: string) => {
      await fs.mkdir(path.join(stubs, name), { recursive: true })
      await fs.writeFile(path.join(stubs, name, 'package.json'), JSON.stringify({ name, type: 'module', exports: './index.js' }))
      await fs.writeFile(path.join(stubs, name, 'index.js'), code)
    }
    await stub('@opencode/plugin', 'export const Plugin = { define: (p) => p }')
    await stub('ai-office-core', `export const logger = () => ({ info() {} })
      export class OfficeFactory { getPrimary() { return { paths: {}, init: async () => { globalThis.inits = (globalThis.inits ?? 0) + 1 } } } }`)
    await stub('ai-office-host-opencode', `export class OpenCodeAdapter {
      async initialize() {} setContext() {} setOfficeFactory() {} async registerTools() {}
      async registerScopeGuardHooks() {} async registerContextHooks() {} shutdown() {} }`)
    const runner = path.join(dir, 'run.mjs')
    const entry = pathToFileURL(path.join(dir, '.opencode', 'plugins', 'oficina.js')).href
    await fs.writeFile(path.join(dir, '.opencode', 'package.json'), '{"type":"module"}')
    await fs.writeFile(runner, `const plugin = (await import(${JSON.stringify(entry)})).default
      await plugin.setup({ location: { directory: ${JSON.stringify(dir)} } })
      console.log(globalThis.inits ?? 0)`)
    const count = async () => (await run(process.execPath, [runner], { env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome } })).stdout.trim()
    expect(await count()).toBe('0')
    await fs.mkdir(path.join(dir, '.oficina'))
    await fs.writeFile(path.join(dir, '.oficina', 'state.json'), '{}')
    expect(await count()).toBe('1')
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('config prints the install locations without --list', async () => {
    const { code, stdout } = await cli(['config'])
    expect(code).toBe(0)
    expect(stdout).toContain('antigravity')
  })
})
