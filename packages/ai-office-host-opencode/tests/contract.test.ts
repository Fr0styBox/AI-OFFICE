/**
 * The office contract (plan 01, section 1) as OpenCode has to honour it.
 * Each case is an attack that 5.4.1 let through.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fakeHost, type FakeHost } from './fakeHost.js'

// A real dispatch loads the agent catalog, which takes seconds.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

let host: FakeHost
afterEach(async () => {
  await host.cleanup()
})

/** Plans one card from a root session and dispatches it. */
async function dispatched(files: Record<string, string> = {}) {
  host = await fakeHost(files)
  const coordinator = host.newSession()
  await host.call(
    'oficina_plan',
    {
      objective: 'x',
      cards: [
        {
          title: 'Create hello.js',
          type: 'implementation',
          requiredCapabilities: ['javascript'],
          scope: { mayTouch: ['hello.js'], forbidden: [] },
          acceptance: ['hello.js exists'],
          gate: 'npm test',
          dependsOn: [],
        },
      ],
    },
    coordinator,
    'build',
  )
  await host.call('oficina_dispatch', { agentId: 'build', spawn: true }, coordinator, 'build')
  const worker = host.spawned[0]!
  const owner = host.state().cards['T-00'].owner as string
  return { coordinator, worker, owner }
}

const evidence = (agentId: string, extra: Record<string, unknown> = {}) => ({
  action: 'add',
  agentId,
  cardId: 'T-00',
  requirementIndex: 0,
  kind: 'artifact',
  ref: 'hello.js',
  ...extra,
})

async function submitted() {
  const run = await dispatched({})
  writeFileSync(path.join(host.dir, 'hello.js'), 'export {}\n')
  await host.call('oficina_evidence', evidence(run.owner), run.worker)
  const out = await host.call(
    'oficina_submit',
    { agentId: run.owner, cardId: 'T-00', handoff: 'Created hello.js', evidence: '$ npm test\n1 passed (exit 0)' },
    run.worker,
  )
  expect(host.state().cards['T-00'].state, out).toBe('review')
  return run
}

const review = (agentId: string) => ({
  agentId,
  cardId: 'T-00',
  verdict: 'approved',
  reason: 'hello.js exists',
  review: 'Read hello.js in full. No findings.',
})

describe('OpenCode honours the office contract', () => {
  it('C01 ignores an invented agentId', async () => {
    const { worker, owner } = await dispatched()
    writeFileSync(path.join(host.dir, 'hello.js'), 'export {}\n')
    const out = await host.call('oficina_evidence', evidence('nobody'), worker)
    const stored = readFileSync(path.join(host.dir, '.oficina', 'evidence', 'T-00.json'), 'utf8')
    expect(stored, out).not.toContain('nobody')
    expect(stored, out).toContain(owner)
  })

  it('C02 a worker runs neither gate, stop nor release', async () => {
    const { worker, owner } = await dispatched()
    for (const [name, args] of [
      ['oficina_gate', { cardId: 'T-00' }],
      ['oficina_stop', { action: 'halt', agentId: owner, reason: 'x' }],
      ['oficina_stop', { action: 'release', agentId: owner, cardId: 'T-00', reason: 'x' }],
    ] as const) {
      expect(await host.call(name, args, worker), `${name} ${JSON.stringify(args)}`).toMatch(/coordinador/i)
    }
    expect(host.state().halt).toBeFalsy()
  })

  it('C05 dispatch leaves the card in_progress', async () => {
    await dispatched()
    expect(host.state().cards['T-00'].state).toBe('in_progress')
  })

  it('C06 rejects evidence that points nowhere', async () => {
    const { worker, owner } = await dispatched()
    const out = await host.call('oficina_evidence', evidence(owner, { ref: 'does-not-exist.js' }), worker)
    let stored = ''
    try {
      stored = readFileSync(path.join(host.dir, '.oficina', 'evidence', 'T-00.json'), 'utf8')
    } catch {
      // nothing was recorded
    }
    expect(stored, out).not.toContain('does-not-exist.js')
  })

  it('C07 a child session does not approve', async () => {
    const { worker } = await submitted()
    const child = host.newSession(worker)
    const reviewer = host.state().cards['T-00'].reviewer as string
    const out = await host.call('oficina_review', review(reviewer), child)
    expect(host.state().cards['T-00'].state, out).toBe('review')
    expect(host.state().cards['T-00'].approval, out).toBeUndefined()
  })

  it('C07 the reviewer the coordinator calls can approve', async () => {
    const { coordinator } = await submitted()
    const called = await host.call('oficina_call', { cardId: 'T-00' }, coordinator, 'build')
    const reviewer = host.state().cards['T-00'].reviewer as string
    expect(reviewer, called).not.toBe('build')
    const out = await host.call('oficina_review', review(reviewer), host.spawned.at(-1)!)
    expect(host.state().cards['T-00'].approval, `${called}\n${out}`).toBeDefined()
  })

  it('C08 an implementation card with no runnable phase does not close', async () => {
    // The package declares no script at all: every technical phase is `na`.
    const run = await dispatched({ 'package.json': '{}' })
    writeFileSync(path.join(host.dir, 'hello.js'), 'export {}\n')
    await host.call('oficina_evidence', evidence(run.owner), run.worker)
    await host.call(
      'oficina_submit',
      { agentId: run.owner, cardId: 'T-00', handoff: 'Created hello.js', evidence: '$ node hello.js\n(exit 0)' },
      run.worker,
    )
    await host.call('oficina_call', { cardId: 'T-00' }, run.coordinator, 'build')
    const reviewer = host.state().cards['T-00'].reviewer as string
    await host.call('oficina_review', review(reviewer), host.spawned.at(-1)!)
    const out = await host.call('oficina_gate', { cardId: 'T-00' }, run.coordinator, 'build')
    expect(host.state().cards['T-00'].state, out).not.toBe('done')
  })

  it('C10 C11 denies writes outside the scope and on the office state', async () => {
    const { worker } = await dispatched()
    await expect(host.native('write', { filePath: 'hello.js' }, worker)).resolves.toBeUndefined()
    await expect(host.native('write', { filePath: 'other.js' }, worker)).rejects.toThrow('OFICINA')
    await expect(host.native('shell', { command: 'echo x > other.js' }, worker)).rejects.toThrow('OFICINA')
    await expect(host.native('write', { filePath: '.oficina/state.json' }, worker)).rejects.toThrow('OFICINA')
  })

  it('C10 records on the card what an unreadable call wrote outside the scope', async () => {
    const { worker } = await dispatched()
    const event = { tool: 'execute', sessionID: worker, id: 'call_exec', input: { code: '…' } }
    await host.hooks['tool.execute.before']!(event)
    writeFileSync(path.join(host.dir, 'leaked.js'), 'x\n')
    await host.hooks['tool.execute.after']!({ tool: 'execute', sessionID: worker, id: 'call_exec' })
    expect(host.state().cards['T-00'].violations).toContain('created leaked.js')
  })

  it('C09 a native subagent without a ticket is refused while the run is open', async () => {
    const { coordinator, worker } = await dispatched()
    for (const sid of [coordinator, worker]) {
      for (const tool of ['subagent', 'task']) {
        await expect(host.native(tool, { prompt: 'go' }, sid)).rejects.toThrow('oficina_dispatch')
      }
    }
  })

  it('C09 native subagents are left alone where there is no run', async () => {
    host = await fakeHost()
    await expect(host.native('subagent', { prompt: 'go' }, host.newSession())).resolves.toBeUndefined()
  })
})
