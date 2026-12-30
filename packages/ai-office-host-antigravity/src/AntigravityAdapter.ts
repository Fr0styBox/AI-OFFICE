/**
 * AntigravityAdapter - HostAdapter implementation for Google Antigravity.
 *
 * AI-OFFICE orchestrates the HOST, not a model API. This adapter drives the
 * native `agy` CLI and ships a native Antigravity plugin (`plugin.json` +
 * skills/rules/agents/hooks). The plugin is validated STRUCTURALLY against the
 * official docs; it is NOT yet certified by the Antigravity toolchain. The
 * remaining manual step is `agy plugin validate --strict` (see README):
 *   https://antigravity.google/docs/plugins/
 *   https://antigravity.google/docs/build-plugins/
 *
 * There is NO model SDK and NO API key: the model and authentication belong to
 * Antigravity. This is NOT the Gemini CLI and does NOT use `~/.gemini/commands`.
 *
 * The core `PlatformType` union includes 'antigravity' and this adapter is wired
 * into the core AdapterFactory via registerAdapter('antigravity', createAntigravityAdapter)
 * at module load (same pattern as the claude-code / codex adapters).
 */

import type {
  HostAdapter,
  SessionConfig,
  Session,
  SessionResult,
  PromptOptions,
  Tool,
  ScopeResult,
  SubagentConfig,
  Subagent,
  SubagentResult,
  ModelConfig,
  InitConfig,
  ExecResult,
} from 'ai-office-core/host';
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

// ============================================================================
// Type Definitions
// ============================================================================

type Usage = { input: number; output: number; total: number };

interface AntigravitySessionState {
  sessionId: string;
  cwd: string;
  model?: ModelConfig;
  process: ChildProcess | null;
  lastResult: string;
  lastUsage: Usage;
  succeeded: boolean;
}

/** `agy --output-format json` envelope: https://antigravity.google/docs/cli/headless */
interface AgyJsonResult {
  status?: string;
  response?: string;
  error?: string;
  usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number };
}

/** Executable to run; overridable so tests can point at a fake CLI. */
export interface AgyCommand {
  command: string;
  prefixArgs?: string[];
}

// ============================================================================
// AntigravityAdapter Implementation
// ============================================================================

export class AntigravityAdapter implements HostAdapter {
  private sessions = new Map<string, AntigravitySessionState>();
  private modelConfig: ModelConfig = { id: 'antigravity', provider: 'google' };
  private initialized = false;
  private cwd: string = process.cwd();

  constructor(private readonly agy: AgyCommand = { command: 'agy' }) {}

  /** Initialize. No API key: Antigravity handles auth and model selection. */
  async initialize(config: InitConfig): Promise<void> {
    this.cwd = config.projectRoot;
    this.initialized = true;
  }

  // ---------------------------------------------------------------------------
  // Session Management
  // ---------------------------------------------------------------------------

  async createSession(config: SessionConfig): Promise<Session> {
    const sessionId = `antigravity-session-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const model = config.model || this.modelConfig;
    this.sessions.set(sessionId, {
      sessionId,
      cwd: config.cwd || this.cwd,
      model,
      process: null,
      lastResult: '',
      lastUsage: { input: 0, output: 0, total: 0 },
      succeeded: false,
    });
    return {
      id: sessionId,
      parentID: config.parentID,
      title: config.title || 'AI-OFFICE Antigravity Session',
      cwd: config.cwd || this.cwd,
      status: 'active',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  async promptSession(sessionId: string, prompt: string, options?: PromptOptions): Promise<SessionResult> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`Session ${sessionId} not found`);
    if (session.process) throw new Error(`Session ${sessionId} already has a running Antigravity task`);
    return this.runAgy(session, prompt, options);
  }

  /**
   * Drives the native `agy` CLI in headless mode:
   * `agy -p <prompt> --output-format json`.
   * There is no system-prompt flag, so a system prompt is prepended to the prompt.
   * https://antigravity.google/docs/cli/headless
   */
  private async runAgy(session: AntigravitySessionState, prompt: string, options?: PromptOptions): Promise<SessionResult> {
    const fullPrompt = options?.systemPrompt ? `${options.systemPrompt}\n\n${prompt}` : prompt;
    const args = [...(this.agy.prefixArgs ?? []), '-p', fullPrompt, '--output-format', 'json'];
    session.succeeded = false;
    session.lastResult = '';
    session.lastUsage = { input: 0, output: 0, total: 0 };
    const failed = (error: string): SessionResult => ({ text: session.lastResult, status: 'failed', error, usage: session.lastUsage });
    try {
      const child = spawn(this.agy.command, args, { cwd: session.cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
      session.process = child;
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      child.stdout?.on('data', (data: Buffer) => { stdout.push(data); });
      child.stderr?.on('data', (data: Buffer) => { stderr.push(data); });
      // `once` also rejects if the child emits `error` (e.g. the binary is missing).
      const [exitCode] = await once(child, 'close');
      const output = Buffer.concat(stdout).toString('utf-8').trim();
      const errorOutput = Buffer.concat(stderr).toString('utf-8').trim();
      const envelope = this.parseResult(output);
      session.lastResult = envelope ? envelope.response ?? '' : output;
      const usage = envelope?.usage;
      const input = usage?.input_tokens || 0;
      const produced = usage?.output_tokens || 0;
      session.lastUsage = { input, output: produced, total: usage?.total_tokens || input + produced };
      if (exitCode !== 0 || envelope?.status !== 'SUCCESS') {
        return failed(
          envelope?.error
            || errorOutput
            || (envelope ? `agy finished with status ${envelope.status ?? 'missing'} (exit code ${exitCode})`
              : `agy returned ${output ? 'output that is not a JSON envelope' : 'no output'} (exit code ${exitCode})`),
        );
      }
      // Headless mode denies what needs approval and still reports success.
      // The wording of that warning is not documented; matched loosely.
      const denied = /^.*(permission denied|denied in headless|requires approval|auto-?denied).*$/im.exec(errorOutput);
      if (denied) return failed(`agy denied an action that needed approval: ${denied[0].trim()}`);
      session.succeeded = true;
      return { text: session.lastResult, status: 'active', usage: session.lastUsage };
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      return failed(err.code === 'ENOENT'
        ? `Could not start Antigravity: the \`agy\` CLI is not on PATH, or the working directory ${session.cwd} does not exist (${err.message})`
        : `Could not start Antigravity: ${err.message}`);
    } finally {
      session.process = null;
    }
  }

  private parseResult(output: string): AgyJsonResult | null {
    try {
      const parsed: unknown = JSON.parse(output);
      return parsed && typeof parsed === 'object' ? (parsed as AgyJsonResult) : null;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Tools & Scope
  // ---------------------------------------------------------------------------

  getAvailableTools(): Tool[] {
    return [
      { name: 'read', description: 'Read a file', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, available: true },
      { name: 'write', description: 'Write a file', inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } } }, available: true },
      { name: 'edit', description: 'Edit a file', inputSchema: { type: 'object', properties: { path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' } } }, available: true },
      { name: 'bash', description: 'Execute shell command', inputSchema: { type: 'object', properties: { command: { type: 'string' } } }, available: true },
      { name: 'glob', description: 'Find files by pattern', inputSchema: { type: 'object', properties: { pattern: { type: 'string' } } }, available: true },
      { name: 'grep', description: 'Search file contents', inputSchema: { type: 'object', properties: { pattern: { type: 'string' } } }, available: true },
      { name: 'list', description: 'List directory', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, available: true },
    ];
  }

  async checkScope(path: string, _operation: 'read' | 'write' | 'exec'): Promise<ScopeResult> {
    const sensitivePatterns = [/\.env$/, /\.env\./, /\.npmrc$/, /\.git[\\/]/, /id_rsa/, /id_ed25519/, /\.pem$/, /\.key$/];
    if (sensitivePatterns.some((p) => p.test(path))) return { allowed: false, reason: 'Sensitive file', kind: 'sensitive_file' };
    return { allowed: true };
  }

  // ---------------------------------------------------------------------------
  // Subagent Management
  // ---------------------------------------------------------------------------

  async spawnSubagent(config: SubagentConfig): Promise<Subagent> {
    const subagentId = `antigravity-subagent-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    this.sessions.set(subagentId, {
      sessionId: subagentId,
      cwd: config.cwd || this.cwd,
      model: config.model || this.modelConfig,
      process: null,
      lastResult: '',
      lastUsage: { input: 0, output: 0, total: 0 },
      succeeded: false,
    });
    let status: Subagent['status'] = 'starting';
    if (config.prompt) {
      const result = await this.promptSession(subagentId, config.prompt, { systemPrompt: config.systemPrompt });
      status = result.status === 'failed' ? 'failed' : 'completed';
    }
    return { sessionId: subagentId, name: config.name, status, createdAt: new Date().toISOString() };
  }

  async getSubagentResult(subagentId: string): Promise<SubagentResult> {
    const sub = this.sessions.get(subagentId);
    return {
      sessionId: subagentId,
      result: sub?.lastResult || '',
      success: sub?.succeeded ?? false,
      completedAt: new Date().toISOString(),
      usage: sub?.lastUsage || { input: 0, output: 0, total: 0 },
    };
  }

  // ---------------------------------------------------------------------------
  // Model Management (host-selected)
  // ---------------------------------------------------------------------------

  getModel(): ModelConfig {
    return this.modelConfig;
  }

  setModel(model: ModelConfig): void {
    this.modelConfig = model;
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  async shutdown(): Promise<void> {
    for (const session of this.sessions.values()) session.process?.kill();
    this.sessions.clear();
    this.initialized = false;
  }

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  async readFile(filePath: string): Promise<string> {
    const fs = await import('node:fs/promises');
    return fs.readFile(await this.resolveSafePath(filePath), 'utf-8');
  }

  async writeFile(filePath: string, content: string): Promise<void> {
    const fs = await import('node:fs/promises');
    await fs.writeFile(await this.resolveSafePath(filePath), content, 'utf-8');
  }

  private async resolveSafePath(input: string): Promise<string> {
    const pathMod = await import('node:path');
    if (typeof input !== 'string' || input.length === 0) throw new Error('Invalid path: path must be a non-empty string');
    if (input.includes('\0')) throw new Error('Invalid path: NUL byte detected');
    const root = pathMod.resolve(this.cwd);
    const candidate = pathMod.isAbsolute(input) ? pathMod.resolve(input) : pathMod.resolve(root, input);
    const relative = pathMod.relative(root, candidate);
    if (relative === '..' || relative.startsWith('..' + pathMod.sep) || pathMod.isAbsolute(relative)) {
      throw new Error('Path traversal detected: path resolves outside project root');
    }
    return candidate;
  }

  async execCommand(cmd: string, args: string[]): Promise<ExecResult> {
    const child: ChildProcess = spawn(cmd, args, { cwd: this.cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (data: Buffer) => { stdout += data.toString(); });
    child.stderr?.on('data', (data: Buffer) => { stderr += data.toString(); });
    const [exitCode] = await once(child, 'close');
    return { exitCode: typeof exitCode === 'number' ? exitCode : 1, stdout, stderr, timedOut: false };
  }
}

// ============================================================================
// Factory Function
// ============================================================================

/** Creates an AntigravityAdapter instance. */
export async function createAntigravityAdapter(config: InitConfig): Promise<AntigravityAdapter> {
  const adapter = new AntigravityAdapter();
  await adapter.initialize(config);
  return adapter;
}

// Auto-register when this module is loaded (same pattern as claude-code / codex).
import { registerAdapter } from 'ai-office-core';
registerAdapter('antigravity', createAntigravityAdapter, false);

// knip-ignore\nexport default AntigravityAdapter;