#!/usr/bin/env node
/**
 * verify-release.mjs — Verificación post-publicación en npm.
 *
 * Comprueba que los 9 workspaces públicos estén publicados en la versión
 * esperada (la del paquete workspace, o `--version <v>` para forzar) y que
 * `dist-tags.latest` apunte a ella. No publica: solo lee el registry.
 *
 * Uso:
 *   node scripts/verify-release.mjs               # versión = package.json workspace
 *   node scripts/verify-release.mjs --version 5.0.5
 *   node scripts/verify-release.mjs --retries 5   # reintenta por propagación
 *   node scripts/verify-release.mjs --tag next    # dist-tag a comprobar (por defecto latest)
 *   node scripts/verify-release.mjs --only a,b    # solo esos paquetes
 *
 * Exit 0 = los 9 paquetes verificados. Exit 1 = alguno falta o difiere.
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { view } from './npm-cmd.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const forcedVersion = flag('--version', null)
const retries = Number(flag('--retries', '5'))
const retryDelayMs = Number(flag('--retry-delay', '3000'))

const tag = flag('--tag', 'latest')
const only = flag('--only', null)?.split(',')

const packagesDir =path.join(root, 'packages')
const workspaces = readdirSync(packagesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => path.join(packagesDir, d.name, 'package.json'))
  .filter((p) => {
    try {
      const pkg = JSON.parse(readFileSync(p, 'utf-8'))
      return pkg.name && pkg.private !== true && (!only || only.includes(pkg.name))
    } catch {
      return false
    }
  })

if (workspaces.length === 0) {
  console.error('verify-release: no public workspaces found under packages/')
  process.exit(1)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let failed = 0
for (const pkgPath of workspaces) {
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'))
  const expected = forcedVersion || pkg.version
  let ok = false
  let lastError = ''

  for (let attempt = 1; attempt <= retries && !ok; attempt++) {
    try {
      const version = await view(`${pkg.name}@${expected}`, 'version')
      const tagged = await view(pkg.name, `dist-tags.${tag}`)
      if (version === expected && tagged === expected) {
        ok = true
      } else {
        lastError = `version=${version} ${tag}=${tagged} expected=${expected}`
      }
    } catch (err) {
      lastError = String(err.message || err)
    }
    if (!ok && attempt < retries) await sleep(retryDelayMs)
  }

  if (ok) {
    console.log(`ok  ${pkg.name}@${expected}`)
  } else {
    failed += 1
    console.error(`FAIL ${pkg.name}: ${lastError}`)
  }
}

if (failed > 0) {
  console.error(`verify-release: ${failed}/${workspaces.length} package(s) not verified`)
  process.exit(1)
}
console.log(`verify-release: ${workspaces.length}/${workspaces.length} packages verified`)
