# Compatibility

The desk rules (identity, card scope, bus, tickets, independent review, gates) live in `ai-office-core` and are wired into all four hosts. Automated tests run against simulated hosts. They are not proof that a real host behaves the same way.

| Host | What the adapter wires up | Live verification |
|------|---------------------------|-------------------|
| **Claude Code** | Office tools with per-agent identity, card scope, bus delivery, help after finishing, independent review, subagent limits, test gate | 2.1.358 with plugin 5.3.x: a two-card run reached done (2026-12-29). The current desk was used for development runs, not re-certified |
| **OpenCode** | Same desk through the plugin API; idle continuation and help after finishing | Plugin loads and a subagent spawns on 2.6.7. No full card closing was seen. `session.idle` and `session.synthetic` are not verified |
| **Codex** | Office MCP server, hooks, agent templates | Not verified (CLI not available) |
| **Antigravity** | Office MCP server, hooks, worker and reviewer agents | Not verified (no real host run) |

"Not tested = not certified."
