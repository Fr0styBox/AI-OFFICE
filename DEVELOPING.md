# Developing AI-OFFICE

## Prerequisites
- Node.js ≥ 22 (LTS)
- npm ≥ 10
- Git

## Quick Start
```bash
git clone https://github.com/SOCRAMbt/AI-OFFICE
cd AI-OFFICE
npm ci
npm run build
npm run test
```

## Monorepo Structure
```
AI-OFFICE/
├── packages/
│   ├── ai-office-core              # Core engine (ZERO platform deps)
│   ├── ai-office-cli               # Unified CLI (bin: ai-office)
│   ├── ai-office-host-opencode     # OpenCode adapter
│   ├── ai-office-host-claudecode   # Claude Code adapter
│   ├── ai-office-host-codex        # Codex adapter (Beta)
│   └── ai-office-host-antigravity  # Antigravity adapter (Preview)
├── .github/workflows/              # CI/CD
├── docs/                           # Documentation
```

## Commands
| Command | Description |
|---------|-------------|
| `npm run build` | Build all 6 packages (Turbo) |
| `npm run typecheck` | TypeScript strict check all |
| `npm run lint` | ESLint (flat config) all |
| `npm run test` | Vitest all packages |
| `npm run test:watch` | Watch mode |
| `npm run coverage` | Coverage report for `ai-office-core` |
| `npm run docs:check` | Verify docs sync |
| `npx knip` | Dead code detection |
| `npm run smoke` | Engine smoke run, no host |

## Running a Single Host
```bash
# OpenCode (native plugin)
npx ai-office-cli install --platform opencode
# Then in OpenCode: ask for the oficina tools

# Claude Code (copies plugin files)
npx ai-office-cli install --platform claude-code

# Codex (copies plugin + marketplace.json)
npx ai-office-cli install --platform codex

# Antigravity (copies plugin)
npx ai-office-cli install --platform antigravity
```

## Testing
- Unit: `npm run test` (all packages)
- One package: `npm test -w ai-office-cli` (build first)
- Coverage: `npm run coverage` reports `ai-office-core`; CI enforces no minimum

## Release Process
1. Changeset: `npx changeset` → `npx changeset version`
2. Merge to main → CI must pass
3. Publish a GitHub release for the version
4. `publish.yml` runs and publishes the six packages
5. Verify provenance: `npm view <package>@<version> dist.attestations` (5.3.0 was published manually and has none)

## Debugging
- Logs go to stderr. There is no debug environment variable; the level is set in code with `configureLogging`.
- State: `.oficina/state.json`
- Artifacts: `.oficina/artifacts/<card-id>/`

## Common Issues
| Issue | Solution |
|-------|----------|
| `npm ci` fails | Delete `node_modules` and re-run. Keep `package-lock.json`: `npm ci` needs it |
| Type errors after edit | `npm run build` (rebuilds dist) |
| Scope guard blocks valid path? | Check `card.scope.mayTouch` includes directory with `/` suffix |
| Path tests fail on macOS | Compare resolved paths (`/var` is a link to `/private/var`) |