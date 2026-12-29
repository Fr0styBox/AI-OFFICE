---
name: ai-office
description: >-
  Explains AI-OFFICE in Claude Code. Use when the user asks about the office,
  the desk (mesa), the message bus, cards, limiting subagents, or requiring
  passing tests before finishing.
---

# AI-OFFICE

`/ai-office:run [--maxagents N] [--maxtotal N] [--gate "cmd"] <task>` runs a task through the office. `/ai-office:mesa` shows the desk.

- `--maxagents` (default 2): subagents running at the same time.
- `--maxtotal`: subagents for the whole run.
- `--gate`: command that must exit 0 (default: `npm test`).

What hooks enforce, not the model:

- Each office agent's identity comes from Claude Code's own `agent_id`.
- A worker can only write inside its card's scope.
- A card is reviewed by a separate subagent, never by its owner or the coordinator.
- Bus messages are pushed to their recipient; a member cannot leave with unanswered requests or an unsubmitted card.

Office state lives in `.oficina/`. Never edit it by hand. Only the user can start a run with limits; suggest the command, do not claim limits are active without it.
