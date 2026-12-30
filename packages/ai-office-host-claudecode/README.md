# ai-office-host-claudecode

The AI-OFFICE plugin for Claude Code: an office of subagents with task cards, a message bus, independent review, strict limits and a test gate, enforced by hooks.

## Install

```bash
claude plugin marketplace add SOCRAMbt/AI-OFFICE
claude plugin install ai-office@ai-office
```

## Use

```
/ai-office:run [--maxagents N] [--maxtotal N] [--gate "cmd"] <task>
```

| Flag | Meaning | Default |
|------|---------|---------|
| `--maxagents` | Subagents running at the same time | 2 |
| `--maxtotal` | Subagents for the whole run | no limit |
| `--gate` | Command that must exit 0 before Claude can finish | `npm test` |

- Flags go before the task text.
- Without `--gate` and without an npm `test` script, the gate fails.
- After 3 gate failures the run ends and is reported as `NOT VERIFIED`.
- Each gate run writes `.oficina/artifacts/cc-<session>/gate.log` in your project.
- Limits and the test gate are enforced only after you run `/ai-office:run`.

## The office

`/ai-office:run` plans the task into cards and seats one subagent per card. `/ai-office:mesa` shows the desk.

- The `oficina_*` tools come from an MCP server bundled with the plugin (`mcp/server.mjs`).
- Hooks identify each agent by Claude Code's `agent_id`, fill in its briefing, keep its writes inside its card, push bus messages to it and keep it at the desk while it owes work.
- A card is done only with evidence, an approval from a separate reviewer subagent and passing gates.
- State lives in `.oficina/` in your project.

Limits: the scope check reads shell commands and compares the file tree after them; it is not a sandbox.

- While a run is open, a subagent without a seat cannot write, and subagents may call only tools of other MCP servers whose name is clearly a read (`get_`, `list_`, `read_`, `search_`, `find_`, `view_`, `describe_`). Doubtful names such as `query`, `fetch` or `check_out` are denied, and so are some harmless ones.
- `PreToolUse` hooks declare `onFailure: "block"`, which needs Claude Code 2.1.295 or later. `/ai-office:run` warns on an older version.
- Accepted limitation: `node -e` (and any inline interpreter code) never counts as read-only, so review and help seats cannot use it.
- Accepted limitation: the tripwire reports after the command ran. It detects a script that wrote `.oficina/state.json`; it does not prevent it. In a tree too large to photograph it says the photo was truncated.
- The plan's 500 ms hook budget is tested loosely and only for `PostToolUse`. A worker's shell command also photographs the tree in `PreToolUse`, which takes longer in large projects and has no time test.
- Pending user authorization, not run: the real-host test (T12) and 100 runs of the end-to-end test on Linux CI (T7).
- Not verified on a real Claude Code: blocking with a broken hook, nested subagents, `SubagentStop` after `SubagentHandback`, and slots of resumed agents. `scripts/t12-real-host.mjs --yes` runs the two-card scenario; it spends quota.

## Status

Run end to end in Claude Code 2.1.358 with real models: two parallel agents, two cards, independent review and gate. See the [CHANGELOG](https://github.com/SOCRAMbt/AI-OFFICE/blob/main/packages/ai-office-host-claudecode/CHANGELOG.md).

## Links

- [Full guide](https://github.com/SOCRAMbt/AI-OFFICE#readme)
- [Issues](https://github.com/SOCRAMbt/AI-OFFICE/issues)

## License

MIT
