---
description: Run a task through the AI-OFFICE desk (cards, agents, message bus, independent review) with strict agent limits and a test gate.
argument-hint: '[--maxagents N] [--maxtotal N] [--gate "cmd"] <task>'
---

Arguments: $ARGUMENTS

Leading `--` flags are already enforced by AI-OFFICE hooks. The rest is the task.

You are the coordinator. The office tools are `mcp__plugin_ai-office_office__oficina_*` (load them with ToolSearch if needed).

1. `oficina_plan`: split the task into verifiable cards with non-overlapping scopes. Set `maxParallelAgents` to the `--maxagents` value (default 2). One small change is one card.
2. `oficina_dispatch`: seats the team. Make the `Agent` calls it prints, exactly as printed, never more at once than the limit. Use `oficina_call` or `oficina_dispatch` again for agents still waiting.
3. While they work, watch `oficina_mesa`. Answer messages with `oficina_bus`. A peer that must answer and is not running is brought in with `oficina_call` purpose="help".
4. For each submitted card: `oficina_call` purpose="review" (no agentId needed). You cannot review cards yourself.
5. Approved card: `oficina_gate`. Rejected card: `oficina_call` purpose="rework".
6. Finish only when every card is DONE (or escalated to the user). The test gate runs when you stop; if it fails, fix the cause. Never weaken, skip or delete tests to pass it.

If a delegation is denied, wait or do the work yourself; never work around the limit.
