#!/usr/bin/env node
/**
 * Moves `latest` to a version that is already published on all six packages.
 *
 *   node scripts/promote-release.mjs [--version 5.4.1]
 *
 * Nothing is moved unless every package has that version under `next`. `cli` is
 * moved last, so an interrupted run still leaves it pointing at a complete set.
 * `npm dist-tag add` needs a token: trusted publishing only covers `publish`, so
 * without one the commands are printed for the owner to run.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RELEASE_ORDER, npm, view } from './npm-cmd.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const i = process.argv.indexOf('--version')
const version =
  i >= 0 ? process.argv[i + 1] : JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version

const missing = []
for (const name of RELEASE_ORDER) {
  if ((await view(name, 'dist-tags.next')) !== version) missing.push(name)
}
if (missing.length > 0) {
  console.error(`latest was not moved: ${version} is not under next for ${missing.join(', ')}`)
  process.exit(1)
}

const commands = RELEASE_ORDER.map((name) => ['dist-tag', 'add', `${name}@${version}`, 'latest'])
if (!process.env.NODE_AUTH_TOKEN) {
  console.error('latest was not moved: there is no token. Run these, in this order:')
  for (const args of commands) console.error(`  npm ${args.join(' ')}`)
  process.exit(1)
}
for (const args of commands) {
  const res = await npm(args)
  if (res.status !== 0) {
    console.error(`npm ${args.join(' ')} failed: ${res.stderr.trim()}`)
    process.exit(1)
  }
  console.log(`latest -> ${args[2]}`)
}
