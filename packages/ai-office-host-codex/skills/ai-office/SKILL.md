---
name: ai-office
description: >-
  Run or work an AI-OFFICE team inside Codex: cards, subagents, message bus,
  independent review and a test gate. Use when the user asks to run the office,
  work a card, or drive a task through gates and evidence. Never calls a model
  API directly.
---

# AI-OFFICE (Codex)

The model and authentication are chosen by Codex, not by this skill. The rules
are enforced by the plugin hooks and the `oficina_*` tools; this is the order.

## Coordinator

1. `oficina_plan` with the objective and cards (disjoint scopes).
2. `oficina_doctor`, follow its probe steps, end the turn.
3. `oficina_dispatch`. If it names missing hooks, ask the user to review `/hooks`.
4. Make each `spawn_agent` call it lists, with the ticket line as the message.
5. For each delivered card: `oficina_call` purpose="review", then `oficina_gate`.

## Subagent

1. `oficina_join` with the ticket, then follow the briefing it returns.
2. Stay inside the card scope. Ask with `oficina_bus`; do not edit other areas.
3. Record real command output with `oficina_evidence`, then `oficina_submit`.
4. Never review your own card.

If the `oficina_*` tools are not available, say so: nothing is being enforced.
