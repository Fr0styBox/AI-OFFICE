# ai-office-host-antigravity

Antigravity adapter for AI-OFFICE (Host Adapter Pattern).

> **Not verified against a real Antigravity CLI or IDE.** The behaviour follows
> the official docs and is tested with a fake `agy` executable and hand-written
> hook events. Please report mismatches.

**Published 5.3.0 is broken for Antigravity** (wrong CLI flags, and the `Stop` hook never blocks). The fixes are in the source but not yet released.

## Install
```bash
npx ai-office-cli install --platform=antigravity
```

Then validate the installed plugin by hand, where `<dir>` is the plugin folder:

```bash
agy plugin validate --strict <dir>
```

- Workspace: `<workspace>/.agents/plugins/ai-office/`
- Global: `~/.gemini/config/plugins/ai-office/`

## What the plugin contains
`plugin.json`, `skills/`, `rules/`, `agents/`, `hooks.json` and `scripts/`.

The `Stop` hook asks the agent to continue while the office found in the
workspace has pending gates, a card `in_progress` or `rework`, or a card in
`review` without approval. It lets the agent stop after a user cancel or an
error, when the run is halted or paused, and after a few continuations.

## Usage
In a session, ask: *"Use the ai-office skill to work card T-01."*

## Not enforced on Antigravity
No subagent limits, no test-command gate and no `oficina_*` card tools. The `SessionStart` hook adds nothing to the session.
Cards live in `.oficina/state.json`; the OpenCode tools are what create them.

## Adapter API
`AntigravityAdapter` implements the `HostAdapter` interface. Each prompt is one
`agy -p <prompt> --output-format json` process. `agy` has no system-prompt flag,
so a system prompt is prepended to the prompt. A run succeeds only with exit code
0 and `status: "SUCCESS"`.

Authenticate once in an interactive `agy` session first. In headless mode,
actions that need approval are denied while the run still succeeds; grant them in
`permissions.allow` of your Antigravity CLI settings.

## Links
- [Headless mode](https://antigravity.google/docs/cli/headless)
- [Hooks](https://antigravity.google/docs/hooks)
- [Plugins](https://antigravity.google/docs/build-plugins)
- [CHANGELOG](https://github.com/SOCRAMbt/AI-OFFICE/blob/main/packages/ai-office-host-antigravity/CHANGELOG.md)
- [Issues](https://github.com/SOCRAMbt/AI-OFFICE/issues)
