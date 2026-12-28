# Compatibility — AI-OFFICE 5.3.0

| Host | What is enforced | Live verification (2026-12-28) |
|------|------------------|--------------------------------|
| **Claude Code** | Test gate on finish, subagent limits, gate.log | Verified on 2.1.358: limit denied extra agents, gate blocked then passed |
| **OpenCode** | Card close requires gate and evidence, parallel dispatch limit | Plugin and tools load on 2.6.7; full gated run not verified |
| **Codex** | Nothing: guided skill | Not verified (CLI not available) |
| **Antigravity** | Nothing in the documented flow: guided skill | Not verified (CLI not available) |

"Not tested = not certified."
