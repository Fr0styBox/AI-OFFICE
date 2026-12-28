# ai-office-core

The platform-independent engine of [AI-OFFICE](https://github.com/SOCRAMbt/AI-OFFICE#readme). It has one runtime dependency (`zod`) and no dependency on any platform SDK.

Most users want [`ai-office-cli`](https://www.npmjs.com/package/ai-office-cli) instead.

## What it does

- Cards with dependencies, stored in `.oficina/state.json`
- Quality gates: technical (build, typecheck, lint, test, diff), security (secrets, dependencies) and requirements (evidence per acceptance criterion)
- Scope guard and tripwire detection
- Message bus, roster and leases between agents
- The `oficina_*` tool definitions (`buildTools`) that a host adapter registers

In the current source, a card is `done` only after an approved review of the submission, evidence for each acceptance criterion and a passing gate. Published 5.3.0 does not enforce the review; see the [CHANGELOG](https://github.com/SOCRAMbt/AI-OFFICE/blob/main/packages/ai-office-core/CHANGELOG.md).

## Install

```bash
npm install ai-office-core
```

Requires Node.js 22 or later. ESM only.

## Quick start

This creates a run with one card. It needs no host adapter.

```typescript
import { OfficeFactory } from 'ai-office-core';

const office = new OfficeFactory().getPrimary(process.cwd());
await office.init(); // creates .oficina/

const state = await office.loadState('Add feature X');
await office.savePlan(state, [
  {
    title: 'Implement feature X',
    type: 'implementation',
    acceptance: ['Tests pass'],
    gate: 'npm test',
  },
]);
```

## Host adapters

`ai-office-core/host` exports the `HostAdapter` interface and `AdapterFactory`. Only `initialize` and `shutdown` are required; the other methods (sessions, subagents, scope check, model, files, commands) are optional capabilities.

Each adapter package registers itself when imported, so import it before asking the factory for it:

```typescript
import { AdapterFactory } from 'ai-office-core/host';
import 'ai-office-host-claudecode';

const adapter = await AdapterFactory.create('claude-code', { projectRoot: process.cwd() });
```

`AdapterFactory.detectAndCreate` picks the host from environment variables:

| Host | Environment variables |
|------|-----------------------|
| Antigravity | `ANTIGRAVITY_SESSION_ID`, `ANTIGRAVITY_CLI` |
| OpenCode | `OPENCODE_CONFIG_DIR`, `OPENCODE_SESSION_ID` |
| Codex | `CODEX_SESSION_ID` |
| Claude Code | `CLAUDE_CODE_ENTRYPOINT` |

The OpenCode adapter only works inside OpenCode, which provides the plugin context.

## Links

- [Architecture](https://github.com/SOCRAMbt/AI-OFFICE/blob/main/docs/ARCHITECTURE.md)
- [Security Policy](https://github.com/SOCRAMbt/AI-OFFICE/blob/main/SECURITY.md)
- [Issues](https://github.com/SOCRAMbt/AI-OFFICE/issues)

## License

MIT
