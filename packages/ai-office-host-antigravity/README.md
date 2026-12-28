# ai-office-host-antigravity

Antigravity adapter for AI-OFFICE (Host Adapter Pattern).

## Install
```bash
npx ai-office-cli install --platform=antigravity
```

## Configuration
- Plugin format: `plugin.json` + `skills/` + `rules/` + `agents/` + `hooks.json` + `scripts/`
- Install location: `<workspace>/.agents/plugins/ai-office/` (workspace) or `~/.gemini/config/plugins/ai-office/` (global)
- Validation: `agy plugin validate --strict`

## Usage
In a session, ask: *"Use the ai-office skill to work card T-01."*

## API
Implements all 14 `HostAdapter` methods via `agy` CLI.

## Links
- [Issues](https://github.com/SOCRAMbt/AI-OFFICE/issues)