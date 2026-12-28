# ai-office-cli

Unified CLI for AI-OFFICE multi-agent orchestration.

## Overview

The `ai-office` CLI installs and manages AI-OFFICE across multiple AI hosts:
- **OpenCode** — native plugin
- **Claude Code** — marketplace plugin
- **Codex** (beta) — local plugin + marketplace.json
- **Antigravity** (beta) — local plugin copy

AI-OFFICE never calls model APIs itself — it orchestrates agents inside your host.

## Installation

```bash
# Global (recommended)
npm install -g ai-office-cli

# Or use npx
npx ai-office-cli install
```

## Commands

| Command | Description |
|---------|-------------|
| `ai-office install` | Asks which host and installs AI-OFFICE |
| `ai-office install --platform <name>` | Install for specific host |
| `ai-office run "<task>"` | Run multi-agent workflow |
| `ai-office detect` | Detect available hosts |
| `ai-office config` | Show configuration |

### Platform Options

| Platform | Flag | Host Binary |
|----------|------|-------------|
| OpenCode | `--platform opencode` | `opencode` |
| Claude Code | `--platform claude-code` | `claude` |
| Codex | `--platform codex` | `codex` |
| Antigravity | `--platform antigravity` | `agy` |

## Requirements

- Node.js ≥ 22
- Host CLI installed and authenticated
- Git

## How it works

```
ai-office install --platform opencode
  → Creates ~/.config/opencode/plugins/oficina.js (native plugin)
  → Registers tools, hooks, auto-continuation

ai-office install --platform claude-code
  → Copies the plugin into ~/.claude/plugins/ai-office-marketplace/
  → Then run: claude plugin marketplace add <that folder>
  → Then run: claude plugin install ai-office@ai-office

ai-office install --platform codex
  → Copies .codex-plugin/ + skills + hooks
  → Wires ~/.agents/plugins/marketplace.json

ai-office install --platform antigravity
  → Copies plugin.json + skills + rules + agents + hooks
  → Creates ~/.gemini/config/plugins/ai-office/
```

## Privacy

AI-OFFICE does not operate its own backend nor send your code to an AI-OFFICE service. Your host agent may send prompts, code, and context to its model provider, depending on the host and provider.

## Links

- [CHANGELOG](CHANGELOG.md)
- [Documentation](https://github.com/SOCRAMbt/AI-OFFICE/tree/main/docs)
- [Security Policy](https://github.com/SOCRAMbt/AI-OFFICE/blob/main/SECURITY.md)
- [Contributing](https://github.com/SOCRAMbt/AI-OFFICE/blob/main/CONTRIBUTING.md)

## Keywords

`cli`, `agent-orchestration`, `opencode`, `claude-code`, `codex`, `antigravity`, `multi-agent`, `typescript`

## License

MIT