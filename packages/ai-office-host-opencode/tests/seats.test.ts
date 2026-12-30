/**
 * Seats: who holds a slot of `maxParallelAgents` (2 by default), and who may be
 * brought to the desk without ending up with two writers on one card.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fakeHost, type FakeHost } from './fakeHost.js'

// A real dispatch loads the agent catalog, which takes seconds.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

let host: FakeHost
afterEach(async () => {
  await host.cleanup()
})

const card = (file: string) => ({
  title: `Create ${file}`,
  type: 'implementation',
  requiredCapabilities: ['javascript'],
  scope: { mayTouch: [file], forbidden: [] },
  acceptance: [`${file} exists`],
  gate: 'npm test',
  dependsOn: [],
})

const FILES = ['hello.js', 'world.js']

/** Plans `count` cards and dispatches them; `seats[i]` works card `ids[i]`. */
async function dispatched(count = 1) {
  host = await fakeHost()
  const coordinator = host.newSession()
  await host.call('oficina_plan', { objective: 'x', cards: FILES.slice(0, count).map(card) }, coordinator, 'build')
  const out = await host.call('oficina_dispatch', { agentId: 'build', spawn: true }, coordinator, 'build')
  expect(host.spawned, out).toHaveLength(count)
  const ids = (host.state().order as string[]).slice(0, count)
  const seats = ids.map((cardId) => {
    const found = Object.entries<any>(host.state().sessions).find(([, s]) => s.cardId === cardId)
    expect(found, `no seat for ${cardId}: ${out}`).toBeDefined()
    return { cardId, session: found![0], owner: found![1].agentId as string }
  })
  return { coordinator, seats }
}

async function submit(seat: { cardId: string; session: string; owner: string }) {
  const file = host.state().cards[seat.cardId].scope.mayTouch[0] as string
  writeFileSync(path.join(host.dir, file), 'export {}\n')
  await host.call(
    'oficina_evidence',
    { action: 'add', agentId: seat.owner, cardId: seat.cardId, requirementIndex: 0, kind: 'artifact', ref: file },
    seat.session,
  )
  const out = await host.call(
    'oficina_submit',
    { agentId: seat.owner, cardId: seat.cardId, handoff: `Created ${file}`, evidence: '$ npm test\n1 passed (exit 0)' },
    seat.session,
  )
  expect(host.state().cards[seat.cardId].state, out).toBe('review')
}

/** Calls the reviewer of a card and records its verdict. */
async function reviewed(coordinator: string, cardId: string, verdict: 'approved' | 'rejected') {
  const before = host.spawned.length
  const called = await host.call('oficina_call', { cardId }, coordinator, 'build')
  expect(host.spawned, called).toHaveLength(before + 1)
  const session = host.spawned.at(-1)!
  const out = await host.call(
    'oficina_review',
    {
      agentId: host.state().cards[cardId].reviewer,
      cardId,
      verdict,
      reason: verdict === 'approved' ? 'fine' : 'missing export',
      review: 'Read the file in full.',
    },
    session,
  )
  expect(host.state().cards[cardId].state, out).toBe(verdict === 'approved' ? 'review' : 'rework')
  return session
}

const call = (coordinator: string, args: Record<string, unknown>) =>
  host.call('oficina_call', args, coordinator, 'build')

describe('a seat is freed when its session is done', () => {
  it('after a rejection the owner can be called back with the cap full', async () => {
    const { coordinator, seats } = await dispatched(1)
    await submit(seats[0]!)
    await reviewed(coordinator, seats[0]!.cardId, 'rejected')
    const out = await call(coordinator, { cardId: seats[0]!.cardId, purpose: 'rework', agentId: seats[0]!.owner })
    expect(host.state().sessions[host.spawned.at(-1)!], out).toMatchObject({ kind: 'work', cardId: seats[0]!.cardId })
  })

  it('with two cards delivered the reviewers get in', async () => {
    const { coordinator, seats } = await dispatched(2)
    for (const seat of seats) await submit(seat)
    for (const seat of seats) await reviewed(coordinator, seat.cardId, 'approved')
  })

  it('release frees the slot', async () => {
    const { coordinator, seats } = await dispatched(2)
    await host.call(
      'oficina_stop',
      { action: 'release', agentId: 'build', targetAgentId: seats[0]!.owner, reason: 'stuck' },
      coordinator,
      'build',
    )
    const before = host.spawned.length
    const out = await call(coordinator, { cardId: seats[1]!.cardId, purpose: 'help', agentId: seats[0]!.owner })
    expect(host.spawned, out).toHaveLength(before + 1)
  })

  it('an idle session gives its seat up only when it owes nothing', async () => {
    const { seats } = await dispatched(2)
    await submit(seats[0]!)
    await host.emit({ type: 'session.idle', data: { sessionID: seats[0]!.session } })
    await host.emit({ type: 'session.idle', data: { sessionID: seats[1]!.session } })
    // Delivered: off the slot count, still on the bus.
    await vi.waitFor(() => expect(host.state().sessions[seats[0]!.session]).toMatchObject({ released: true }), {
      timeout: 10_000,
    })
    expect(host.state().sessions[seats[1]!.session].released).toBeFalsy()
  })
})

describe('oficina_call never seats a second writer', () => {
  it('refuses rework on a card that was not sent back', async () => {
    const { coordinator, seats } = await dispatched(1)
    const out = await call(coordinator, { cardId: seats[0]!.cardId, purpose: 'rework', agentId: seats[0]!.owner })
    expect(host.spawned, out).toHaveLength(1)
    expect(out).toContain('in_progress')
  })

  it('refuses a second rework while the first one is seated', async () => {
    const { coordinator, seats } = await dispatched(1)
    await submit(seats[0]!)
    await reviewed(coordinator, seats[0]!.cardId, 'rejected')
    const args = { cardId: seats[0]!.cardId, purpose: 'rework', agentId: seats[0]!.owner }
    await call(coordinator, args)
    const seated = host.spawned.length
    const out = await call(coordinator, args)
    expect(host.spawned, out).toHaveLength(seated)
    expect(out).toContain(`ya tiene a ${seats[0]!.owner}`)
  })

  it('refuses help on a delivered card', async () => {
    const { coordinator, seats } = await dispatched(1)
    await submit(seats[0]!)
    const out = await call(coordinator, { cardId: seats[0]!.cardId, purpose: 'help', agentId: seats[0]!.owner })
    expect(host.spawned, out).toHaveLength(1)
    expect(out).toContain('review')
  })
})
