# Security Policy

## Supported Versions
| Version | Supported |
|---------|-----------|
| 5.x     | ✅ Yes    |
| < 5.0   | ❌ No     |

## Reporting a Vulnerability
Report privately at https://github.com/SOCRAMbt/AI-OFFICE/security/advisories/new. Do NOT open a public issue for a vulnerability.

## Scope
AI-OFFICE is a multi-host agent orchestration framework. This policy covers:
- Core engine (`ai-office-core`)
- CLI (`ai-office-cli`)
- Host adapters: OpenCode, Claude Code, Codex, Antigravity

## Residual Risks
1. **Host-dependent risks**: Each host (OpenCode, Claude Code, Codex, Antigravity) has its own threat model. Claude Code and OpenCode gates verify results. The Codex plugin enforces nothing. The Antigravity plugin ships a `Stop` hook that is not verified on a real host. No gate replaces OS-level sandboxing. The gates run your project's commands with your user's permissions (the Claude Code gate through a shell), so use them only in projects you trust.
2. **Process execution**: the host adapters start CLIs with `shell:false`. They set no timeout and do not kill process trees. A compromised host binary can bypass AI-OFFICE controls.
3. **Scope enforcement** (OpenCode only): the central sandbox (canonicalization, symlinks) blocks out-of-scope writes. Versions before 5.1.0 had a substring-matching bug that crafted command strings could bypass.
4. **Secrets in output**: command output is **not redacted**. It is stored as is in `.oficina/` (`gates.md`, `gate.log`), so do not commit that folder or share it without checking it. The secret gate redacts only the values it finds itself, and its pattern matching is not exhaustive.
5. **Idempotency**: the message bus deduplicates messages that carry the same optional `idempotencyKey`. There is no event-level deduplication.

## Controls Implemented
- OpenCode gate commands: 10-minute timeout, exit code captured, no shell except for package manager shims on Windows
- Claude Code gate: 9-minute timeout, exit code captured, runs in a shell
- Central scope sandbox: canonicalization, physical symlink resolution, fail-closed
- Host adapter capabilities: declared by the OpenCode adapter, derived from implemented methods for the others
- Evidence-based gates (OpenCode): build, typecheck, lint, test, secret scan, diff review
- No tokens committed to the repo; a secret scan runs in CI

## Releases and provenance

The packages of version 5.3.0 were published manually from the maintainer's npm account. They carry **no npm provenance attestations**.

`.github/workflows/publish.yml` publishes with `--provenance` over OIDC, but still passes an `NPM_TOKEN` secret as a fallback. Check a given version with `npm view <package>@<version> dist.attestations`: no output means no provenance. SLSA 3 is not claimed.

## Dependency overrides

The root `package.json` pins these transitive dependencies through `overrides`: `zod`, `glob`, `minimatch`, `rimraf`, `cacache`, `make-fetch-happen`, `pacote`, `sigstore`, `tuf-js`, `effect`, `tar`, `toml`. They apply to this repository only, not to people who install the published packages.

## Development dependencies

Vitest, ESLint, Knip and the other `devDependencies` are not part of the published packages. CI runs `npm audit --omit=dev`, so their advisories do not block a build.
