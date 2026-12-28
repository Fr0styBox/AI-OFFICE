# Compatibility: repository `main` (5.3.0 plus unreleased fixes)

| Host | What is enforced | Live verification (2026-12-28) |
|------|------------------|--------------------------------|
| **Claude Code** | During `/ai-office:run`: subagent limits and a test gate (gives up after 3 failures), `gate.log` | Verified on 2.1.358 before the latest fixes: limit denied extra agents, gate blocked then passed. After them: unit tests and `claude plugin validate` only |
| **OpenCode** | Card close requires review, gate and evidence; scope checks; parallel dispatch limit | Plugin loads and a subagent spawns on 2.6.7. A full card closing with a real model was not seen |
| **Codex** | Nothing: skill and context hook | Not verified (CLI not available) |
| **Antigravity** | No gates or limits. A stop hook checks existing `.oficina` state | Not verified (CLI not available) |

"Not tested = not certified."

## Known problems in the published 5.3.0 packages

These are fixed in the repository and not yet released to npm:

- A run cannot close when a worker is bound.
- The Claude Code hooks count denied or unstarted subagents against `--maxtotal`, can run the gate while a background subagent works, and misread `--gate` in smart quotes.
- A card can reach `done` without a review.
- OpenCode does not spawn subagents.
- `ai-office run` fails on every host.
- The Codex and Antigravity adapters are broken, and the Antigravity gate hook never blocks.
- The Codex installer can overwrite a marketplace file.
