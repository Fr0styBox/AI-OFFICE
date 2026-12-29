# Compatibility: 5.4.0

| Host | What is enforced | Live verification  |
|------|------------------|--------------------------------|
| **Claude Code** | Office tools with per-agent identity, card scope, bus delivery and independent review; during `/ai-office:run`: subagent limits and a test gate (gives up after 3 failures) | 2.1.358: a full two-card run with real models reached done (2026-12-29) |
| **OpenCode** | Card close requires review, gate and evidence; scope checks; parallel dispatch limit | Plugin loads and a subagent spawns on 2.6.7. A full card closing with a real model was not seen |
| **Codex** | Nothing: skill and context hook | Not verified (CLI not available) |
| **Antigravity** | No gates or limits. A stop hook checks existing `.oficina` state | Not verified (CLI not available) |

"Not tested = not certified."
