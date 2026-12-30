---
name: ai-office
description: >-
  Run the AI-OFFICE desk inside Antigravity. Use when the user asks to plan work
  as cards, run the office loop, work a card, or drive a task through review and
  gates. Orchestrates the Antigravity host and never calls a model API directly.
---

# AI-OFFICE (Antigravity)

AI-OFFICE orchestrates work through the host. The model and authentication are
chosen by Antigravity, not by this skill. This is not the Gemini CLI and does
not use `~/.gemini/commands`.

The `oficina_*` tools are on the MCP server `ai-office_office`. Never edit
`.oficina/` by hand.

## Coordinator (the conversation the user talks to)

1. `oficina_plan`: cards with disjoint scopes, acceptance criteria and a gate.
2. `oficina_dispatch`: returns one `AI-OFFICE ticket tk-...` line per worker.
3. `invoke_subagent` with one entry per ticket line as its `Prompt`. The office
   replaces it with the briefing.
4. Follow `oficina_next` / `oficina_board`. For a submitted card call
   `oficina_call` with `purpose="review"` and launch the ticket it returns.
5. `oficina_gate`, or `oficina_stop` if the user wants to stop.

## Worker or reviewer (launched with a ticket)

1. `oficina_join` with the ticket, before anything else.
2. Stay inside the card scope. Ask peers with `oficina_bus`.
3. Record real command output with `oficina_evidence`, then `oficina_submit`.
4. Never review your own card.
