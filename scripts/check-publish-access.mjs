#!/usr/bin/env node
/**
 * Before the first publish: the token must be able to write all six packages.
 *
 * Trusted publishing (OIDC) has no equivalent check; there the publish order and
 * the `next` tag are what keep a partial release away from users.
 */
import { RELEASE_ORDER, npm } from './npm-cmd.mjs'

if (!process.env.NODE_AUTH_TOKEN) {
  console.log('no token: trusted publishing cannot be pre-checked, continuing')
  process.exit(0)
}

async function ask(args) {
  const res = await npm(args)
  if (res.status !== 0) {
    console.error(`npm ${args.join(' ')} failed: ${res.stderr.trim()}`)
    process.exit(1)
  }
  return res.stdout
}

const user = (await ask(['whoami'])).trim()
const access = JSON.parse(await ask(['access', 'list', 'packages', user, '--json']))
const denied = RELEASE_ORDER.filter((name) => !String(access[name] ?? '').includes('write'))
if (denied.length > 0) {
  console.error(`${user} has no write access to: ${denied.join(', ')}. Nothing was published.`)
  process.exit(1)
}
console.log(`${user} can write the ${RELEASE_ORDER.length} packages`)
