/** The committed bundles are what users install, so they must match the sources. */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file: string) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

describe('committed plugin bundles', () => {
  it('match a fresh build (run `npm run build` and commit the result)', { timeout: 60_000 }, () => {
    const out = mkdtempSync(path.join(tmpdir(), 'ai-office-bundle-'));
    try {
      execFileSync('node', [path.join(root, 'scripts', 'bundle.mjs')], { env: { ...process.env, BUNDLE_OUT: out } });
      for (const file of ['mcp/server.mjs', 'hooks/desk.mjs']) {
        expect(read(path.join(root, file)) === read(path.join(out, file)), `${file} is stale`).toBe(true);
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
