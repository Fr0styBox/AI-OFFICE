# Threat model: AI-OFFICE

## Assets
- Project source code and configuration (written by the host's agents)
- AI-OFFICE state (`.oficina/`: cards, roster, leases, bus, artifacts)
- Host sessions (OpenCode, Claude Code, Codex, Antigravity)
- npm packages and the GitHub repository

## Trust boundaries

The user sets objectives and approves releases. AI-OFFICE runs inside, or next to, a host that it does not control. The host binary, the model and the project's own test scripts are outside AI-OFFICE's control.

| Host | Controls AI-OFFICE adds |
|---|---|
| OpenCode | Desk rules in the plugin; real host behaviour partly unverified |
| Claude Code | Desk rules through hooks and an MCP server |
| Codex | Desk rules through hooks and an MCP server; not verified in a real host |
| Antigravity | Desk rules through hooks and an MCP server; not verified in a real host |

Hooks are guardrails, not a sandbox. Residual limits:

- Writes made by an interpreter or a script file are detected afterwards at best.
- `node -e` and similar are always treated as writes, even when they only read.
- A host that disables or skips hooks enforces nothing. Each host README lists its own gaps.

## Threat actors
| Actor | Motivation | Capability |
|-------|------------|------------|
| Malicious host binary | Supply chain | Full host control |
| Prompt-injected agent | Data exfiltration, sabotage | Whatever the host lets it do |
| Malicious npm package | Dependency confusion | Install scripts |
| CI/CD compromise | Credential theft | GitHub Actions secrets |
| Insider with admin access | Sabotage | Full repository access |

## Scenarios and controls

| # | Scenario | Control | Limits |
|---|----------|---------|--------|
| 1 | Agent writes outside its card scope | Path canonicalization and symlink checks block the write; a tripwire records what slips through and the card cannot close until reverted | Interpreter writes are detected, not prevented |
| 2 | Two agents work the same card | Exclusive lease per card; tripwire reports out-of-scope changes | OpenCode engine only. The tripwire does not revert |
| 3 | Worker hangs | Lease expiry; circuit breaker on repeated gate failures; 10 minute timeout per gate command (9 in Claude Code) | No general timeout on worker sessions |
| 4 | Model claims success without proof | OpenCode: gate, evidence and an approved review. Claude Code: test command must exit 0 | A weak or modified test script still passes |
| 5 | Corrupted state | Atomic writes and file locks | `reconcile` (`recovery.ts`) exists but nothing calls it automatically |
| 6 | Duplicate bus message | Optional idempotency key on messages | Not a general event deduplication |
| 7 | Secrets in logs | Secret-scan findings are redacted | Command output is stored unredacted in `gates.md` and `gate.log` |
| 8 | Compromised host binary | None | Use an OS-level sandbox |
| 9 | Malicious npm dependency | Committed lockfile, `npm audit --omit=dev` in CI | Release 5.3.0 was published manually, without provenance |
| 10 | Prompt injection | Scope and roles are enforced in code; a verdict is accepted only from a seated reviewer that is not the owner or coordinator | Relies on the host reporting identity honestly |

## Gate commands run with your privileges

Gates execute the project's own `build`, `typecheck`, `lint` and `test` scripts, and Claude Code's `--gate` runs through a shell. Do not run them on a repository you do not trust.

**Gates are not a sandbox.** For high-security work, run the host in a container or VM.
