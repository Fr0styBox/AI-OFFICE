# ai-office-host-opencode

OpenCode plugin adapter for [AI-OFFICE](https://github.com/SOCRAMbt/AI-OFFICE#readme): work cards with scope limits, review, evidence and quality gates.

## Status

The current source loads in OpenCode 2.6.7 and spawns subagents there. A full card closed with a real model has not been observed; that flow is covered by a test with a fake host context.

**Published 5.3.0 never spawns subagents in OpenCode.** The fix is listed under Unreleased in the [CHANGELOG](https://github.com/SOCRAMbt/AI-OFFICE/blob/main/packages/ai-office-host-opencode/CHANGELOG.md).

## Install

```bash
npx ai-office-cli install --platform opencode
```

This writes the plugin entry to `~/.config/opencode/plugins/oficina.js` (or `<dir>/.opencode/plugins/oficina.js` with `--target <dir>`). Then install its dependencies in that config folder and restart OpenCode:

```bash
cd ~/.config/opencode
npm install ai-office-core ai-office-host-opencode @opencode/plugin
```

Requires Node.js 22 or later and OpenCode with the `@opencode/plugin` v2 SDK.

## What it registers

18 tools:

`oficina_plan`, `oficina_assign`, `oficina_dispatch`, `oficina_spawn`, `oficina_brief`, `oficina_next`, `oficina_submit`, `oficina_review`, `oficina_evidence`, `oficina_gate`, `oficina_status`, `oficina_board`, `oficina_mesa`, `oficina_ficha`, `oficina_bus`, `oficina_bus_cleanup`, `oficina_escalate`, `oficina_stop`.

Hooks:

| Hook | Purpose |
|------|---------|
| `tool.hook("execute.before")` | Scope guard, tripwire snapshot, coordinator write lock |
| `tool.hook("execute.after")` | Tripwire check |
| `permission.hook("evaluate")` | Deny out-of-scope operations |
| `session.hook("context")` | Adds run state to each model call |
| `session.hook("compaction")` | Keeps run state through compaction |
| `event.subscribe` (`session.idle`) | Resumes the coordinator while cards are open, up to a limit |

## Working a card

Ask OpenCode to use the `oficina` tools. A card is `done` only after an approved review, evidence for each acceptance criterion and a passing gate. `ai-office run` is not available for OpenCode.

## Links

- [Documentation](https://github.com/SOCRAMbt/AI-OFFICE#readme)
- [Security Policy](https://github.com/SOCRAMbt/AI-OFFICE/blob/main/SECURITY.md)
- [Issues](https://github.com/SOCRAMbt/AI-OFFICE/issues)

## License

MIT
