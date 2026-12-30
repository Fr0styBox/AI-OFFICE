/**
 * CodexAdapter - HostAdapter implementation for the Codex CLI.
 *
 * `codex exec --json` is a bounded, JSONL-producing workflow. It is not a
 * JSON-RPC server, so each prompt is an exec invocation while the adapter
 * retains the logical AI-OFFICE session and latest result.
 */
import type { HostAdapter, SessionConfig, Session, SessionResult, PromptOptions, Tool, ScopeResult, SubagentConfig, Subagent, SubagentResult, ModelConfig, InitConfig, ExecResult } from 'ai-office-core/host';
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolveCodexCommand } from './resolveCodex.js';
import { checkScope } from 'ai-office-core';
import { realpath } from 'node:fs/promises';
import path from 'node:path';

type Usage = { input: number; output: number; total: number };
type CodexSessionState = { sessionId: string; cwd: string; model?: ModelConfig; process: ChildProcess | null; lastResult: string; lastUsage: Usage; succeeded: boolean; threadId?: string; pending?: Promise<unknown> };
type CodexEvent = { type?: string; thread_id?: string; error?: { message?: string }; item?: { type?: string; text?: string; content?: string; message?: string; usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number } }; message?: string; result?: string; response?: string; usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number } };

export class CodexAdapter implements HostAdapter {
  private sessions = new Map<string, CodexSessionState>();
  private modelConfig: ModelConfig = { id: '', provider: 'openai' };
  private initialized = false;
  private cwd = process.cwd();
  private readonly maxSubagents: number;
  private readonly execTimeoutMs: number;

  constructor(options: { maxSubagents?: number; execTimeoutMs?: number } = {}) {
    this.maxSubagents = options.maxSubagents ?? 2;
    this.execTimeoutMs = options.execTimeoutMs ?? 120_000;
  }

  async initialize(config: InitConfig): Promise<void> { this.cwd = config.projectRoot; this.initialized = true; }

  async createSession(config: SessionConfig): Promise<Session> {
    const sessionId = `codex-session-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    this.sessions.set(sessionId, { sessionId, cwd: config.cwd || this.cwd, model: config.model, process: null, lastResult: '', lastUsage: { input: 0, output: 0, total: 0 }, succeeded: false });
    return { id: sessionId, parentID: config.parentID, title: config.title || 'AI-OFFICE Codex Session', cwd: config.cwd || this.cwd, status: 'active', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  }

  async promptSession(sessionId: string, prompt: string, options?: PromptOptions): Promise<SessionResult> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`Session ${sessionId} not found`);
    if (session.process) throw new Error(`Session ${sessionId} already has a running Codex task`);
    return this.runCodexExec(session, prompt, options);
  }

  private async runCodexExec(session: CodexSessionState, prompt: string, options?: PromptOptions): Promise<SessionResult> {
    const args = ['exec', '--json', '--sandbox', 'workspace-write'];
    // Only pin a model the caller chose; otherwise Codex uses its own default.
    const model = session.model?.id || this.modelConfig.id;
    if (model) args.push('--model', model);
    if (options?.systemPrompt) args.push('--config', `developer_instructions=${JSON.stringify(options.systemPrompt)}`);
    // Keep the history of the logical session: resume the thread Codex opened.
    if (session.threadId) args.push('resume', session.threadId);
    // `--` stops a prompt that starts with `-` from being parsed as a flag.
    args.push('--', prompt);
    session.succeeded = false;
    session.lastResult = '';
    session.lastUsage = { input: 0, output: 0, total: 0 };
    const failed = (error: string): SessionResult => ({ text: session.lastResult, status: 'failed', error, usage: session.lastUsage });
    try {
      const { command, prefixArgs } = resolveCodexCommand();
      const child = spawn(command, [...prefixArgs, ...args], { cwd: session.cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
      session.process = child;
      const stdout: Buffer[] = []; const stderr: Buffer[] = [];
      child.stdout?.on('data', (data: Buffer) => { stdout.push(data); });
      child.stderr?.on('data', (data: Buffer) => { stderr.push(data); });
      // `once` also rejects if the child emits `error` (e.g. the binary is missing).
      const [exitCode] = await once(child, 'close');
      const output = Buffer.concat(stdout).toString('utf-8');
      const errorOutput = Buffer.concat(stderr).toString('utf-8').trim();
      const parsed = this.parseJsonl(output);
      session.lastResult = parsed.text || output.trim();
      session.lastUsage = parsed.usage;
      if (parsed.threadId) session.threadId = parsed.threadId;
      // A bare `error` event can precede a retry, so it only counts without `turn.completed`.
      const failure = parsed.turnFailed
        || (exitCode !== 0 ? parsed.error || errorOutput || `codex exec exited with code ${exitCode}` : '')
        || (!parsed.completed && (parsed.error || (!parsed.text && 'codex exec produced no agent message')));
      if (failure) {
        const outsideGit = /skip-git-repo-check|not inside a trusted directory/i.test(`${errorOutput} ${failure}`);
        return failed(outsideGit ? `Codex only runs inside a Git repository: ${session.cwd} is not one (run \`git init\` there). ${failure}` : failure);
      }
      session.succeeded = true;
      return { text: session.lastResult, status: 'active', usage: session.lastUsage };
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      return failed(err.code === 'ENOENT'
        ? `Could not start Codex: the \`codex\` CLI is not on PATH, or the working directory ${session.cwd} does not exist (${err.message})`
        : `Could not start Codex: ${err.message}`);
    } finally { session.process = null; }
  }

  private parseJsonl(output: string): { text: string; usage: Usage; completed: boolean; turnFailed: string; error: string; threadId: string } {
    const texts: string[] = []; const usage: Usage = { input: 0, output: 0, total: 0 };
    let completed = false; let turnFailed = ''; let error = ''; let threadId = '';
    for (const line of output.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line) as CodexEvent;
        if (event.type === 'thread.started' && event.thread_id) threadId = event.thread_id;
        if (event.type === 'turn.completed') completed = true;
        if (event.type === 'turn.failed') { turnFailed = event.error?.message || 'Codex turn failed'; continue; }
        if (event.type === 'error') { error = event.message || 'Codex reported an error'; continue; }
        // Reasoning, command and error items are not the agent's answer.
        const itemType = event.item?.type;
        const isAnswer = !itemType || itemType === 'agent_message' || itemType === 'assistant_message';
        const text = (isAnswer ? event.item?.text || event.item?.content || event.item?.message : undefined) || event.result || event.response || event.message;
        if (typeof text === 'string') texts.push(text);
        const reported = event.item?.usage || event.usage;
        if (reported) { usage.input += reported.input_tokens || 0; usage.output += reported.output_tokens || 0; usage.total += reported.total_tokens || 0; }
      } catch { /* preserve only structured JSONL events */ }
    }
    if (usage.total === 0) usage.total = usage.input + usage.output;
    return { text: texts.at(-1) || '', usage, completed, turnFailed, error, threadId };
  }

  getAvailableTools(): Tool[] { return ['read', 'write', 'edit', 'bash', 'glob', 'grep', 'list'].map(name => ({ name, description: `${name} through Codex`, inputSchema: { type: 'object' }, available: true })); }
  async checkScope(filePath: string, _operation: 'read' | 'write' | 'exec'): Promise<ScopeResult> {
    // Resolves symlinks and junctions, and refuses sensitive files.
    const verdict = await checkScope(this.cwd, filePath, { mayTouch: ['**'], forbidden: [] });
    return verdict.allowed ? { allowed: true } : { allowed: false, reason: verdict.reason, kind: 'sensitive_file' };
  }

  /** Returns as soon as the run is started; `getSubagentResult` waits for it. */
  async spawnSubagent(config: SubagentConfig): Promise<Subagent> {
    const running = [...this.sessions.values()].filter((s) => s.pending).length;
    if (config.prompt && running >= this.maxSubagents) throw new Error(`Subagent limit reached (${running}/${this.maxSubagents} running)`);
    const subagentId = `codex-subagent-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const session: CodexSessionState = { sessionId: subagentId, cwd: config.cwd || this.cwd, model: config.model, process: null, lastResult: '', lastUsage: { input: 0, output: 0, total: 0 }, succeeded: false };
    this.sessions.set(subagentId, session);
    if (config.prompt) {
      session.pending = this.promptSession(subagentId, config.prompt, { systemPrompt: config.systemPrompt }).finally(() => { session.pending = undefined; });
    }
    return { sessionId: subagentId, name: config.name, status: 'starting', createdAt: new Date().toISOString() };
  }
  async getSubagentResult(subagentId: string): Promise<SubagentResult> { const sub = this.sessions.get(subagentId); await sub?.pending; return { sessionId: subagentId, result: sub?.lastResult || '', success: sub?.succeeded ?? false, completedAt: new Date().toISOString(), usage: sub?.lastUsage || { input: 0, output: 0, total: 0 } }; }
  getModel(): ModelConfig { return this.modelConfig; }
  setModel(model: ModelConfig): void { this.modelConfig = model; }
  async shutdown(): Promise<void> {
    const running = [...this.sessions.values()].filter((session) => session.process);
    const closed = running.map((session) => once(session.process!, 'close').catch(() => undefined));
    for (const session of running) session.process?.kill();
    await Promise.all(closed);
    this.sessions.clear();
    this.initialized = false;
  }

  async readFile(filePath: string): Promise<string> { const fs = await import('node:fs/promises'); return fs.readFile(await this.resolveSafePath(filePath), 'utf-8'); }
  async writeFile(filePath: string, content: string): Promise<void> { const fs = await import('node:fs/promises'); await fs.writeFile(await this.resolveSafePath(filePath), content, 'utf-8'); }
  /** The real path, after symlinks and junctions, must stay inside the project. */
  private async resolveSafePath(input: string): Promise<string> {
    if (!input || input.includes('\0')) throw new Error('Invalid path');
    const root = await realpath(this.cwd);
    // A file that does not exist yet is judged by its closest existing folder.
    let current = path.resolve(root, input);
    const tail: string[] = [];
    let real: string | undefined;
    while (!real) {
      try { real = path.join(await realpath(current), ...tail); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || path.dirname(current) === current) throw error;
        tail.unshift(path.basename(current));
        current = path.dirname(current);
      }
    }
    const relative = path.relative(root, real);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Path traversal detected: path resolves outside project root');
    return real;
  }
  async execCommand(cmd: string, args: string[]): Promise<ExecResult> {
    const child = spawn(cmd, args, { cwd: this.cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: false }); let stdout = ''; let stderr = '';
    child.stdout?.on('data', (data: Buffer) => { stdout += data.toString(); }); child.stderr?.on('data', (data: Buffer) => { stderr += data.toString(); });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, this.execTimeoutMs);
    try {
      const [exitCode] = await once(child, 'close');
      return { exitCode: typeof exitCode === 'number' ? exitCode : 1, stdout, stderr, timedOut };
    } finally { clearTimeout(timer); }
  }
}

export async function createCodexAdapter(config: InitConfig): Promise<CodexAdapter> { const adapter = new CodexAdapter(); await adapter.initialize(config); return adapter; }
import { registerAdapter } from 'ai-office-core';
registerAdapter('codex', createCodexAdapter, false);
