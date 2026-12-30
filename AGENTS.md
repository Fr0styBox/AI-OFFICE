# AGENTS.md - AI-OFFICE Monorepo

## Project Overview

AI-OFFICE: Multi-platform agent orchestration with Host Adapter Pattern.

**Monorepo**: 6 packages managed with Turborepo
- `ai-office-core` - Platform-agnostic core engine
- `ai-office-host-opencode` - OpenCode adapter (native)
- `ai-office-host-claudecode` - Claude Code adapter (native)
- `ai-office-host-codex` - Codex adapter (native)
- `ai-office-host-antigravity` - Antigravity adapter (native)
- `ai-office-cli` - Unified CLI (`ai-office-cli` on npm, bin `ai-office`)

**Native hosts:** OpenCode, Claude Code, Codex, Antigravity. Any other agent
uses the `proof-of-done` skill (instructions only).

## Architecture

The core engine (`ai-office-core`) has no platform SDKs. Host integration goes through the `HostAdapter` interface (`packages/ai-office-core/src/host/HostAdapter.ts`). Only `initialize` and `shutdown` are required; the other methods are optional capabilities.

| Package | How it integrates |
|---|---|
| `ai-office-host-opencode` | OpenCode plugin API (`src/OpenCodeAdapter.ts`, peer `@opencode/plugin`). Registers the `oficina_*` tools and hooks. |
| `ai-office-host-claudecode` | Plugin with the office MCP server and desk hooks; `hooks/office.mjs` adds the test gate and subagent limits. `src/ClaudeCodeAdapter.ts` runs the `claude` CLI. |
| `ai-office-host-codex` | Plugin with the office MCP server, hooks, agent templates and skill. `src/CodexAdapter.ts` runs `codex exec --json`. |
| `ai-office-host-antigravity` | Plugin with the office MCP server, hooks, worker and reviewer agents, rules and skill. `src/AntigravityAdapter.ts` runs `agy -p`. |

Codex and Antigravity are not verified against their real CLIs.

## Commands

```bash
npm ci               # install
npm run build        # all packages (Turbo)
npm run typecheck
npm run lint
npm test             # all packages
npm run test:watch
npm run coverage     # ai-office-core report
npm run docs:check   # generated facts and doc rules (docs:sync regenerates)
npm run smoke        # engine smoke run, no host
npm run clean
npx knip --exclude exports,types,files
```

One package: `npm test -w ai-office-host-opencode` (build first).

## Layout

```
packages/<name>/src/        TypeScript sources
packages/<name>/tests/      Vitest tests
packages/ai-office-core/src/
├── index.ts                barrel export
├── host/                   HostAdapter, AdapterFactory, PlatformType
├── hooks/                  plugin hooks
├── tools/                  tool definitions
└── office.ts, state.ts, gates.ts, bus.ts, ...
```

Shared TypeScript config: `packages/ai-office-core/tsconfig.base.json` (ES2023, `strict`, `noUncheckedIndexedAccess`). Turbo tasks are in `turbo.json`.

## CI

`.github/workflows/ci.yml` runs: typecheck, lint and build (Node 22 and 24), tests (Node 22 and 24 on Linux, Windows and macOS; macOS on Node 22 only), a smoke job per host, per-package checks, coverage (report only, no enforced minimum), Semgrep and `npm audit --omit=dev`, Knip, docs check, and a release dry run on `main`.

## Releases

See "Release Process" in `DEVELOPING.md`. The root package is private; `publish.yml` publishes each workspace. Version 5.3.0 was published manually and has no provenance.

## Code Standards

- TypeScript strict mode.
- No `any` without justification.
- Typed errors.

## Adding an Adapter

1. Create `packages/ai-office-host-<name>/`.
2. Implement `HostAdapter` and call `registerAdapter('<name>', createAdapter)`.
3. Add it to the CLI, to the CI matrices in `ci.yml` and `publish.yml`, and to `PUBLIC_PKGS` in `scripts/check-docs.ts`.
4. Add a README, a LICENSE and tests.
