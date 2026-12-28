---
description: Run a task with strict agent limits and a test gate that must pass before you can finish.
argument-hint: '[--maxagents N] [--maxtotal N] [--gate "cmd"] <task>'
---

Arguments: $ARGUMENTS

Leading `--` flags are already enforced by AI-OFFICE hooks. The rest is the task.

1. Split the task into verifiable slices.
2. Do the work. Delegate only independent slices, within the announced limits. If a delegation is denied, wait or do it yourself; never work around the limit.
3. Use the `ai-office:reviewer` agent for review when the limits allow it.
4. Finish only when the work is done. The gate runs when you stop; if it fails, fix the cause. Never weaken, skip or delete tests to pass it.
