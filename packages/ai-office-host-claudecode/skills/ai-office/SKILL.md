---
name: ai-office
description: >-
  Explains AI-OFFICE in Claude Code. Use when the user asks how to limit
  subagents, require passing tests before finishing, or work an AI-OFFICE card.
---

# AI-OFFICE

The user starts an enforced run with:

`/ai-office:run [--maxagents N] [--maxtotal N] [--gate "cmd"] <task>`

- `--maxagents` (default 2): subagents running at the same time.
- `--maxtotal`: subagents for the whole run.
- `--gate`: command that must exit 0 (default: `npm test`).

Hooks enforce these. Only the user can start a run; suggest the command, do not claim the limits are active without it.

If `.oficina/artifacts/<card-id>/card.md` exists and the user asks to work that card, read it, stay inside its scope, record real command output as evidence and do not self-approve.
