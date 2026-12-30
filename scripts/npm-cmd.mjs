/**
 * Runs the npm CLI without a shell (on Windows `npm` is a .cmd file, and a shell
 * would split paths with spaces), plus the few registry helpers the release
 * scripts share.
 */
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'

/** Internal dependencies first: publishing and tag moves follow this order. */
export const RELEASE_ORDER = [
  'ai-office-core',
  'ai-office-host-antigravity',
  'ai-office-host-claudecode',
  'ai-office-host-codex',
  'ai-office-host-opencode',
  'ai-office-cli',
]

function npmCli() {
  const bin = path.dirname(process.execPath)
  return [
    process.env.npm_execpath,
    path.join(bin, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(bin, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].find((p) => p && p.endsWith('npm-cli.js') && existsSync(p))
}

/** @returns {Promise<{status: number, stdout: string, stderr: string}>} never rejects */
export function npm(args, { cwd, env = process.env } = {}) {
  const cli = npmCli()
  const [cmd, argv] = cli ? [process.execPath, [cli, ...args]] : ['npm', args]
  return new Promise((resolve) => {
    execFile(cmd, argv, { cwd, env, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ status: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr })
    })
  })
}

/** Packs `dir` into `destination` and returns the tarball path. */
export async function packDirectory(dir, destination, env = process.env) {
  const res = await npm(['pack', '--json', '--pack-destination', destination], { cwd: dir, env })
  if (res.status !== 0) throw new Error(`npm pack failed in ${dir}: ${res.stderr}`)
  return path.join(destination, JSON.parse(res.stdout)[0].filename)
}

export function integrityOf(file) {
  return `sha512-${createHash('sha512').update(readFileSync(file)).digest('base64')}`
}

/**
 * One field of a package as the registry has it, or '' when the package or the
 * version does not exist. Any other registry failure throws: "could not ask" must
 * never read as "not published".
 */
export async function view(spec, field, env = process.env) {
  const res = await npm(['view', spec, field, '--json', '--prefer-online'], { env })
  if (res.status !== 0) {
    if (`${res.stdout}${res.stderr}`.includes('E404')) return ''
    throw new Error(`npm view ${spec} ${field} failed: ${res.stderr.trim()}`)
  }
  return res.stdout.trim() ? String(JSON.parse(res.stdout)) : ''
}
