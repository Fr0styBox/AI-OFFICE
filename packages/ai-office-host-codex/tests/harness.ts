/** Drives the desk hook and the office tools the way Codex would: hook first, then the tool. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { handle, HANDLERS, type HookInput } from '../src/hooks/desk.js'
import { callTool } from '../src/office/tools.js'

export const TOOL = 'mcp__ai-office__'

export function project() {
  const root = mkdtempSync(path.join(tmpdir(), 'codex desk '))
  const data = mkdtempSync(path.join(tmpdir(), 'codex data '))
  process.env.AI_OFFICE_CODEX_DATA = data
  mkdirSync(path.join(root, 'src'))
  mkdirSync(path.join(root, 'docs'))
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'demo', scripts: { test: 'node -e "console.log(\'1 passed\')"' } }))
  // Stands for the installed hooks bundle: heartbeats carry its hash.
  const script = path.join(data, 'desk.mjs')
  writeFileSync(script, '// bundle v1\n')
  let n = 0

  const hook = (handler: string, input: Partial<HookInput> = {}) =>
    handle(handler, { session_id: 'main', cwd: root, tool_use_id: `u${++n}`, ...input } as HookInput, { script })
  const before = (tool: string, toolInput: Record<string, unknown>, agent?: string, session = 'main') => {
    const handler = tool === 'apply_patch' ? 'pre-patch' : tool === 'Bash' ? 'pre-shell' : tool.startsWith('mcp__') ? 'pre-office' : 'pre-spawn'
    return hook(handler, { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: toolInput, agent_id: agent, session_id: session })
  }
  const call = async (name: string, args: Record<string, unknown> = {}, agent?: string, session = 'main') => {
    const pre = (await before(`${TOOL}${name}`, args, agent, session)) as any
    return callTool(name, pre.hookSpecificOutput.updatedInput, { script })
  }
  const beatAll = async (session = 'main', skip?: string) => {
    for (const handler of HANDLERS) {
      if (handler !== skip) await hook(handler, { session_id: session, tool_name: 'Read', tool_input: {} })
    }
  }
  const state = () => JSON.parse(readFileSync(path.join(root, '.oficina', 'state.json'), 'utf8'))
  const cleanup = () => {
    for (const dir of [root, data]) rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
  return { root, data, script, hook, before, call, beatAll, state, cleanup }
}

export const decision = (out: any): string | undefined => out.hookSpecificOutput?.permissionDecision

export const addFile = (file: string) => ({ command: `*** Begin Patch\n*** Add File: ${file}\n+x\n*** End Patch` })

export const card = (title: string, dir: string) => ({
  title,
  type: 'implementation',
  requiredCapabilities: ['javascript'],
  scope: { mayTouch: [`${dir}/**`], forbidden: [] },
  acceptance: [`${dir}/out.js exists`],
  gate: 'tests pass',
  dependsOn: [],
})

export const ticketsIn = (text: string): string[] => [...new Set(text.match(/tk-[0-9a-f]{12}/g) ?? [])]
