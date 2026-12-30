import { describe, it, expect, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Importing the adapter module registers it with the core AdapterFactory at load
// time (registerAdapter('antigravity', createAntigravityAdapter, false)).
import '../src/AntigravityAdapter.js'
import { AdapterFactory, detectPlatform, isPlatformRegistered } from 'ai-office-core/host'

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const syncScript = path.join(pkgDir, 'scripts', 'sync-plugin-version.mjs')

const K = {
  agySession: 'ANTIGRAVITY' + '_SESSION_ID',
  agyCli: 'ANTIGRAVITY' + '_CLI',
  google: 'GOOGLE' + '_API_KEY',
  gemini: 'GEMINI' + '_API_KEY',
  grok: 'GROK' + '_API_KEY',
  xai: 'XAI' + '_API_KEY',
  ocDir: 'OPENCODE' + '_CONFIG_DIR',
  ocSession: 'OPENCODE' + '_SESSION_ID',
  codex: 'CODEX' + '_SESSION_ID',
  claude: 'CLAUDE' + '_CODE' + '_ENTRYPOINT',
}
const ENV_KEYS = [
  K.agySession, K.agyCli, K.google, K.gemini, K.grok, K.xai,
  K.ocDir, K.ocSession, K.codex, K.claude,
]
const saved: Record<string, string | undefined> = {}
for (const k of ENV_KEYS) saved[k] = process.env[k]
function clearEnv() { for (const k of ENV_KEYS) delete process.env[k] }
afterEach(() => { for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } })

describe('Antigravity registration + AdapterFactory (E2E wiring)', () => {
  it('registers antigravity at module load', () => {
    expect(isPlatformRegistered('antigravity')).toBe(true)
  })

  it('AdapterFactory.create("antigravity") resolves to a working adapter', async () => {
    const adapter = await AdapterFactory.create('antigravity', { projectRoot: process.cwd() })
    expect(adapter).toBeDefined()
    const session = await adapter.createSession({ title: 'factory' })
    expect(session.id).toContain('antigravity')
    await adapter.shutdown()
  })
})

describe('autodetection: ANTIGRAVITY_* priority, retired keys ignored', () => {
  it('ANTIGRAVITY_SESSION_ID alone detects antigravity', () => {
    clearEnv()
    process.env[K.agySession] = 's-1'
    expect(detectPlatform()).toBe('antigravity')
  })

  it('ANTIGRAVITY_* wins even when a GOOGLE key is present', () => {
    clearEnv()
    process.env[K.google] = 'ambient-google-key'
    process.env[K.agySession] = 's-1'
    expect(detectPlatform()).toBe('antigravity')
  })

  it('retired provider keys alone never select a platform', () => {
    clearEnv()
    process.env[K.google] = 'x'
    process.env[K.gemini] = 'x'
    process.env[K.grok] = 'x'
    process.env[K.xai] = 'x'
    expect(detectPlatform()).toBeNull()
  })
})

describe('plugin.json version tracks the workspace version', () => {
  it('plugin.json version === workspace root package.json version', () => {
    const manifest = JSON.parse(readFileSync(path.join(pkgDir, 'plugin.json'), 'utf-8'))
    const ws = JSON.parse(readFileSync(path.resolve(pkgDir, '..', '..', 'package.json'), 'utf-8'))
    expect(manifest.version).toBe(ws.version)
  })

  it('prepack builds the hook and server it publishes', () => {
    const pkg = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf-8'))
    expect(pkg.scripts.prepack).toContain('bundle.mjs')
  })

  it('sync-plugin-version.mjs --check exits 0 when in sync', () => {
    const r = spawnSync(process.execPath, [syncScript, '--check'], { encoding: 'utf-8' })
    expect(r.status).toBe(0)
  })
})
