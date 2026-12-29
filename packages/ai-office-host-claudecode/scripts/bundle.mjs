/**
 * Builds the two programs Claude Code runs. The plugin is installed straight
 * from git with no `npm install`, so each one must be a single committed file.
 */
import { build } from 'esbuild';
import { cpSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.BUNDLE_OUT || root;
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

for (const [entry, file] of [
  ['src/mcp/server.ts', 'mcp/server.mjs'],
  ['src/hooks/desk.ts', 'hooks/desk.mjs'],
]) {
  await build({
    absWorkingDir: root,
    entryPoints: [entry],
    outfile: path.join(out, file),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    define: { PLUGIN_VERSION: JSON.stringify(version) },
    // Some bundled dependencies are CommonJS and call require().
    banner: { js: "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);" },
    legalComments: 'none',
    logLevel: 'warning',
  });
}
// The engine reads its stack traits from disk, next to the server.
cpSync(path.join(root, '..', 'ai-office-core', 'traits'), path.join(out, 'mcp', 'traits'), { recursive: true });
