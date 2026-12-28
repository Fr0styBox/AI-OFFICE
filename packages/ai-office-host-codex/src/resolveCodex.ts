/**
 * Locate the `codex` executable without a shell.
 *
 * On Windows, npm installs CLIs as `.cmd` shims, which `spawn(shell:false)`
 * cannot run (ENOENT). Running them through a shell would expose the prompt to
 * cmd.exe metacharacter injection, so instead we read the shim and launch the
 * JavaScript entry (with Node) or the binary it points to directly.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface CodexCommand { command: string; prefixArgs: string[] }

export function resolveCodexCommand(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): CodexCommand {
  const fallback: CodexCommand = { command: 'codex', prefixArgs: [] };
  if (platform !== 'win32') return fallback;
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH');
  const dirs = (pathKey ? env[pathKey] || '' : '').split(path.delimiter)
    .map((dir) => dir.replace(/^"|"$/g, ''))
    .filter((dir) => path.isAbsolute(dir));
  for (const dir of dirs) {
    const exe = path.join(dir, 'codex.exe');
    if (existsSync(exe)) return { command: exe, prefixArgs: [] };
    const shim = path.join(dir, 'codex.cmd');
    if (existsSync(shim)) return fromShim(shim, dir);
  }
  return fallback;
}

function fromShim(shim: string, dir: string): CodexCommand {
  // npm writes "%dp0%\node_modules\...\codex.js"; older and pnpm shims write "%~dp0\...".
  const targets = [...readFileSync(shim, 'utf-8').matchAll(/"%(?:~dp0|dp0%)\\?([^"%]+)"/gi)]
    .map((match) => path.join(dir, ...(match[1] as string).split('\\')))
    .filter((target) => path.basename(target).toLowerCase() !== 'node.exe' && existsSync(target));
  const script = targets.find((target) => /\.[cm]?js$/i.test(target));
  if (script) {
    const bundled = path.join(dir, 'node.exe');
    const current = /^node(\.exe)?$/i.test(path.basename(process.execPath)) ? process.execPath : 'node';
    return { command: existsSync(bundled) ? bundled : current, prefixArgs: [script] };
  }
  const binary = targets.find((target) => /\.exe$/i.test(target));
  if (binary) return { command: binary, prefixArgs: [] };
  throw new Error(`Cannot run ${shim} without a shell: no JavaScript or .exe target found in the shim`);
}
