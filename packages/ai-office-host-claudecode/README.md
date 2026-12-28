# ai-office-host-claudecode

The AI-OFFICE plugin for Claude Code: strict subagent limits and a test gate, enforced by hooks.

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
- Nothing is enforced until you run `/ai-office:run`.

The plugin does not register the `oficina_*` card tools. Those are available in [OpenCode](https://www.npmjs.com/package/ai-office-host-opencode).

## Status

Agent limit and gate were checked in a live Claude Code 2.1.358 session before the latest unreleased fixes. Those fixes are covered by unit tests and `claude plugin validate` only. See the [CHANGELOG](https://github.com/SOCRAMbt/AI-OFFICE/blob/main/packages/ai-office-host-claudecode/CHANGELOG.md).

## Links

- [Full guide](https://github.com/SOCRAMbt/AI-OFFICE#readme)
- [Issues](https://github.com/SOCRAMbt/AI-OFFICE/issues)

## License

MIT
