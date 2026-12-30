#!/usr/bin/env node
/**
 * Publishes one already packed tarball under the `next` tag, and can be re-run.
 *
 *   node scripts/publish-package.mjs <file.tgz>
 *
 * The same file is published and compared (`dist.integrity`), so a version that
 * is already there with the same content is skipped (exit 0) and one with other
 * content fails (exit 1). `latest` is moved later, by promote-release.mjs.
 * Provenance is enabled by the workflow through NPM_CONFIG_PROVENANCE.
 */
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { integrityOf, npm, view } from './npm-cmd.mjs'

const file = process.argv[2] ? path.resolve(process.argv[2]) : ''
if (!file) {
  console.error('usage: publish-package.mjs <file.tgz>')
  process.exit(2)
}

// `tar` reads the manifest that is really inside the file being published.
const { name, version } = JSON.parse(
  execFileSync('tar', ['-xOf', path.basename(file), 'package/package.json'], {
    cwd: path.dirname(file),
    encoding: 'utf8',
  }),
)
const local = integrityOf(file)
const published = await view(`${name}@${version}`, 'dist.integrity')

if (published === local) {
  console.log(`skip: ${name}@${version} is already published with the same content`)
} else if (published) {
  console.error(`ERROR: ${name}@${version} exists with different content`)
  console.error(`  local:    ${local}`)
  console.error(`  registry: ${published}`)
  process.exit(1)
} else {
  const res = await npm(['publish', file, '--tag', 'next', '--access', 'public'])
  process.stdout.write(res.stdout)
  process.stderr.write(res.stderr)
  if (res.status !== 0) process.exit(1)
  console.log(`published: ${name}@${version} under next`)
}
