#!/usr/bin/env node
/**
 * Packs the six public workspaces once, into one directory that the publish jobs
 * consume. Each one is packed twice and the two integrities must match: a tarball
 * that is not reproducible could not be re-published or compared later.
 *
 *   node scripts/pack-release.mjs <destination>
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RELEASE_ORDER, integrityOf, packDirectory } from './npm-cmd.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const destination = path.resolve(process.argv[2] ?? 'dist-release')
const second = mkdtempSync(path.join(os.tmpdir(), 'ai-office-pack-'))
mkdirSync(destination, { recursive: true })

let failed = false
try {
  for (const name of RELEASE_ORDER) {
    const dir = path.join(root, 'packages', name)
    const file = await packDirectory(dir, destination)
    const again = await packDirectory(dir, second)
    if (integrityOf(file) !== integrityOf(again)) {
      failed = true
      console.error(`FAIL ${name}: two packs of the same sources differ`)
    } else {
      console.log(`ok  ${path.basename(file)} ${integrityOf(file)}`)
    }
  }
} finally {
  rmSync(second, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
