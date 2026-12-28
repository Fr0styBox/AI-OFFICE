# ai-office-host-codex

Codex adapter for AI-OFFICE (Host Adapter Pattern).

> **Not verified against a real Codex CLI.** The behaviour follows the official
> docs and is tested with a fake `codex` executable. Please report mismatches.

**Published 5.3.0 is broken for Codex** (dead default model and wrong CLI flags). The fixes are in the source but not yet released.

## Install
```bash
npx ai-office-cli install --platform=codex
```

Copying the files is not enough. Finish by hand:

1. Install the plugin: run `/plugins` inside Codex, or
   `codex plugin add ai-office@<marketplace>` (the installer's default marketplace
   name is `local-plugins`; check with `codex plugin marketplace list`).
2. Trust the hook: run `/hooks` inside Codex and approve the AI-OFFICE
   `SessionStart` hook. Untrusted hooks do not run, and an update that changes the
   hook must be approved again.

## What the plugin contains
- `.codex-plugin/plugin.json` — manifest
- `skills/ai-office/` — the `ai-office` skill
- `hooks/hooks.json` — `SessionStart` runs `session_start.mjs`, which adds the
  AI-OFFICE run and card summary to the session context

## Usage
In a session, ask: *"Use the ai-office skill to work card T-01."*

## Not enforced on Codex
No subagent limits, no test-command gate and no `oficina_*` card tools. The hook only adds context.
Cards live in `.oficina/state.json`; the OpenCode tools are what create them.

## Adapter API
`CodexAdapter` implements the `HostAdapter` interface. Each prompt is one
`codex exec --json --sandbox workspace-write -- <prompt>` process (JSONL events,
not a JSON-RPC server).

- The working directory must be inside a Git repository.
- `--model` is passed only when you set a model; otherwise Codex uses its default.
- On Windows the npm `codex.cmd` shim is resolved to its target and run without a shell.

## Links
- [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)
- [Codex hooks](https://learn.chatgpt.com/docs/hooks)
- [CHANGELOG](https://github.com/SOCRAMbt/AI-OFFICE/blob/main/packages/ai-office-host-codex/CHANGELOG.md)
- [Issues](https://github.com/SOCRAMbt/AI-OFFICE/issues)
