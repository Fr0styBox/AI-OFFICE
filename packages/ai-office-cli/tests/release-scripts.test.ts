/**
 * Release safety (plan 00, section 5, R1 to R5).
 *
 * Everything runs against a registry on 127.0.0.1 with its own npmrc and cache:
 * nothing is published and the user's npm configuration is never read.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const script = (name: string) => path.join(root, 'scripts', name);
const load = (name: string) => import(pathToFileURL(script(name)).href);
const PUBLIC = [
  'ai-office-core',
  'ai-office-host-antigravity',
  'ai-office-host-claudecode',
  'ai-office-host-codex',
  'ai-office-host-opencode',
  'ai-office-cli',
];

interface Stored {
  versions: Record<string, { name: string; version: string; dist: Record<string, string> }>;
  tags: Record<string, string>;
}

const packages = new Map<string, Stored>();
/** Package names the fake registry refuses to publish. */
const refused = new Set<string>();
/** Packages the token may write. */
let writable: string[] = [];
let server: http.Server;
let registry = '';
let tmp = '';
let env: NodeJS.ProcessEnv = {};

function reply(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function handle(req: http.IncomingMessage, res: http.ServerResponse, raw: string): void {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]!);
  if (url === '/-/whoami') return reply(res, 200, { username: 'tester' });
  if (/^\/-\/(org|user)\/tester\/package$/.test(url)) {
    return reply(res, 200, Object.fromEntries(writable.map((n) => [n, 'write'])));
  }
  const tag = /^\/-\/package\/([^/]+)\/dist-tags(?:\/([^/]+))?$/.exec(url);
  if (tag) {
    const stored = packages.get(tag[1]!);
    if (!stored) return reply(res, 404, { error: 'Not found' });
    if (req.method === 'GET') return reply(res, 200, stored.tags);
    stored.tags[tag[2]!] = JSON.parse(raw) as string;
    return reply(res, 201, { ok: true });
  }
  const name = url.slice(1).split('/')[0]!;
  if (req.method === 'PUT') {
    if (refused.has(name)) return reply(res, 403, { error: 'Forbidden' });
    const body = JSON.parse(raw);
    const stored = packages.get(name) ?? { versions: {}, tags: {} };
    for (const [version, manifest] of Object.entries(body.versions)) {
      if (stored.versions[version]) return reply(res, 409, { error: 'version exists' });
      stored.versions[version] = manifest as Stored['versions'][string];
    }
    Object.assign(stored.tags, body['dist-tags']);
    packages.set(name, stored);
    return reply(res, 201, { ok: true });
  }
  const stored = packages.get(name);
  if (!stored) return reply(res, 404, { error: 'Not found' });
  return reply(res, 200, { _id: name, name, 'dist-tags': stored.tags, versions: stored.versions });
}

function run(name: string, args: string[]): Promise<{ status: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script(name), ...args], { cwd: root, env });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (status) => resolve({ status: status ?? 1, out }));
  });
}

/** A minimal package packed by the real `npm pack` helper. */
async function tarball(name: string, version: string, content: string): Promise<string> {
  const dir = fs.mkdtempSync(path.join(tmp, 'pkg-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version, main: 'index.js' }));
  fs.writeFileSync(path.join(dir, 'index.js'), content);
  const { packDirectory } = await load('npm-cmd.mjs');
  return packDirectory(dir, fs.mkdtempSync(path.join(tmp, 'out-')), env);
}

const integrityOf = (file: string) => `sha512-${createHash('sha512').update(fs.readFileSync(file)).digest('base64')}`;

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-release-'));
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => handle(req, res, raw));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  registry = `http://127.0.0.1:${port}/`;
  const npmrc = path.join(tmp, 'npmrc');
  fs.writeFileSync(npmrc, `registry=${registry}\n//127.0.0.1:${port}/:_authToken=fake\n`);
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/^npm_config_/i.test(k) && k !== 'NODE_AUTH_TOKEN'),
  );
  env = {
    ...clean,
    npm_config_userconfig: npmrc,
    npm_config_globalconfig: path.join(tmp, 'none'),
    npm_config_cache: path.join(tmp, 'cache'),
    npm_config_registry: registry,
    npm_config_update_notifier: 'false',
  };
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  packages.clear();
  refused.clear();
  writable = [...PUBLIC];
});

describe('R1: internal dependencies are exact', () => {
  it('flags ranges on ai-office-* packages only', async () => {
    const { findLooseInternalDeps } = await load('check-docs.ts');
    expect(
      findLooseInternalDeps('ai-office-cli', {
        dependencies: { 'ai-office-core': '^5.4.1', 'ai-office-host-codex': '~5.4.1', chalk: '^5.3.0' },
        peerDependencies: { 'ai-office-host-opencode': '5.4.1' },
      }),
    ).toHaveLength(2);
  });

  it('holds for every public manifest of the repo', async () => {
    const { findLooseInternalDeps } = await load('check-docs.ts');
    for (const name of PUBLIC) {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, 'packages', name, 'package.json'), 'utf8'));
      expect(findLooseInternalDeps(name, manifest)).toEqual([]);
    }
  });
});

describe('R2 and R3: order of publish.yml', () => {
  const jobs = () => {
    const text = fs.readFileSync(path.join(root, '.github', 'workflows', 'publish.yml'), 'utf8').replace(/\r\n/g, '\n');
    const found = new Map<string, { body: string; needs: string[] }>();
    for (const block of text.split(/^jobs:$/m)[1]!.split(/^(?= {2}[a-z][\w-]*:$)/m)) {
      const name = /^ {2}([a-z][\w-]*):$/m.exec(block)?.[1];
      if (!name) continue;
      const needs = /^ {4}needs: (.+)$/m.exec(block)?.[1] ?? '';
      found.set(name, { body: block, needs: needs.replace(/[[\]\s]/g, '').split(',').filter(Boolean) });
    }
    return found;
  };

  it('publishes core, then hosts, then cli after the five are verified', () => {
    const all = jobs();
    expect(all.get('publish-core')!.needs).toEqual(expect.arrayContaining(['preflight', 'access']));
    expect(all.get('publish-hosts')!.needs).toContain('publish-core');
    expect(all.get('verify-hosts')!.needs).toContain('publish-hosts');
    expect(all.get('publish-cli')!.needs).toContain('verify-hosts');
    for (const name of PUBLIC.slice(0, 5)) expect(all.get('verify-hosts')!.body).toContain(name);
    expect(all.get('publish-cli')!.body).toContain('ai-office-cli-');
  });

  it('publishes under next and promotes latest only after verifying all six', () => {
    const all = jobs();
    for (const job of ['publish-core', 'publish-hosts', 'publish-cli']) {
      expect(all.get(job)!.body).toContain('scripts/publish-package.mjs');
      expect(all.get(job)!.body).toContain('NPM_CONFIG_PROVENANCE: true');
      expect(all.get(job)!.body).not.toMatch(/npm publish/);
    }
    const promote = all.get('promote')!;
    expect(promote.needs).toContain('publish-cli');
    expect(promote.body.indexOf('verify-release.mjs --tag next')).toBeGreaterThan(-1);
    expect(promote.body.indexOf('promote-release.mjs')).toBeGreaterThan(
      promote.body.indexOf('verify-release.mjs --tag next'),
    );
  });
});

describe('R3: latest does not move on a partial release', () => {
  const seed = (name: string, versions: string[], tags: Record<string, string>) =>
    packages.set(name, {
      versions: Object.fromEntries(versions.map((v) => [v, { name, version: v, dist: { integrity: 'sha512-x' } }])),
      tags,
    });

  it('a host that failed to publish leaves latest untouched', async () => {
    for (const name of PUBLIC) seed(name, ['1.0.0'], { latest: '1.0.0' });
    refused.add('ai-office-host-codex');
    for (const name of PUBLIC) {
      const file = await tarball(name, '1.0.1', 'module.exports = 1\n');
      const res = await run('publish-package.mjs', [file]);
      expect(res.status === 0, res.out).toBe(name !== 'ai-office-host-codex');
    }
    const res = await run('promote-release.mjs', ['--version', '1.0.1']);
    expect(res.status, res.out).toBe(1);
    for (const name of PUBLIC) expect(packages.get(name)!.tags.latest).toBe('1.0.0');
  }, 120_000);

  it('moves latest on all six once every package is under next', async () => {
    for (const name of PUBLIC) seed(name, ['1.0.0', '1.0.1'], { latest: '1.0.0', next: '1.0.1' });
    const env0 = env.NODE_AUTH_TOKEN;
    env.NODE_AUTH_TOKEN = 'fake';
    const res = await run('promote-release.mjs', ['--version', '1.0.1']);
    env.NODE_AUTH_TOKEN = env0;
    expect(res.status, res.out).toBe(0);
    for (const name of PUBLIC) expect(packages.get(name)!.tags.latest).toBe('1.0.1');
  }, 120_000);

  it('verify-release checks the requested tag', async () => {
    seed('ai-office-core', ['1.0.0', '1.0.1'], { latest: '1.0.0', next: '1.0.1' });
    const args = ['--version', '1.0.1', '--only', 'ai-office-core', '--retries', '1'];
    expect((await run('verify-release.mjs', [...args, '--tag', 'next'])).status).toBe(0);
    expect((await run('verify-release.mjs', args)).status).toBe(1);
  }, 60_000);
});

describe('R4: write access is checked before the first publish', () => {
  it('fails, publishing nothing, when one package is not writable', async () => {
    env.NODE_AUTH_TOKEN = 'fake';
    writable = PUBLIC.filter((n) => n !== 'ai-office-host-opencode');
    const denied = await run('check-publish-access.mjs', []);
    writable = [...PUBLIC];
    const granted = await run('check-publish-access.mjs', []);
    delete env.NODE_AUTH_TOKEN;
    expect(denied.status, denied.out).toBe(1);
    expect(denied.out).toContain('ai-office-host-opencode');
    expect(granted.status, granted.out).toBe(0);
    expect(packages.size).toBe(0);
  }, 60_000);

  it('cannot pre-check trusted publishing and says so', async () => {
    const res = await run('check-publish-access.mjs', []);
    expect(res.status, res.out).toBe(0);
    expect(res.out).toContain('trusted publishing');
  });
});

describe('R5: re-running a publication', () => {
  it('skips the same content and fails on different content under the same version', async () => {
    const file = await tarball('ai-office-core', '2.0.0', 'module.exports = 1\n');
    expect((await run('publish-package.mjs', [file])).status).toBe(0);
    expect(packages.get('ai-office-core')!.tags).toEqual({ next: '2.0.0' });
    expect(packages.get('ai-office-core')!.versions['2.0.0']!.dist.integrity).toBe(integrityOf(file));

    const again = await run('publish-package.mjs', [file]);
    expect(again.status, again.out).toBe(0);
    expect(again.out).toContain('skip');

    const other = await tarball('ai-office-core', '2.0.0', 'module.exports = 2\n');
    const res = await run('publish-package.mjs', [other]);
    expect(res.status, res.out).toBe(1);
  }, 60_000);

  it('two clean packs of the same sources have the same integrity', async () => {
    const a = await tarball('ai-office-core', '2.0.0', 'module.exports = 1\n');
    const b = await tarball('ai-office-core', '2.0.0', 'module.exports = 1\n');
    expect(integrityOf(a)).toBe(integrityOf(b));
  }, 60_000);
});
