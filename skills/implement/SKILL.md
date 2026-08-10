---
name: implement
description: This skill should be used when the user wants to work a finished PLAN into code in a devloop project — when they say "implement this", "work the plan", "build the tasks", "start implementing", or after plan and before verify. Delegates to the implementer agent, which works the PLAN.md tasks test-first and commits them.
argument-hint: "<feature-name>"
allowed-tools:
  - Glob
  - Task
  - Bash
  - PowerShell
---

# implement — work the PLAN into code

This is a **thin** stage: it delegates the real work to the `implementer` agent, which works the
`PLAN.md` tasks into code, tests, and commits. Keeping implementation in the agent preserves context
hygiene — the detailed edit-by-edit reasoning stays out of this conversation; only the summary returns.

## Process

1. The feature name is `$ARGUMENTS` (slash-invoked) or inferred from the conversation / asked when
   empty (model-invoked). **Slugify** it (lowercase, hyphens) → `<slug>` — never `active`,
   `heal-active`, `stage-active`, or `kill` (reserved machine-state slugs); a collision suffixes `-feature`.
   Parse an optional **`heal`** token from the arguments (the driver's self-heal loop passes it after a
   verify FAIL); absent by default → a normal implement. Resolve the feature root: run
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/feature-root.mjs" <slug>` → `<FR>`. Empty output = in-tree
   (`<FR>` is the repo root; keep today's relative paths). Exit 2 = ambiguous — stop and surface the
   helper's error verbatim, never guess. A printed absolute path seats artifact reads and the agent
   dispatch there for the rest of this process.

2. **Check the precondition.** Confirm `<FR>/specs/<slug>/PLAN.md` (in-tree: `specs/<slug>/PLAN.md`)
   exists. If it does not, stop and tell
   the user to run `/devloop:plan <feature-name>` first — implement needs a task plan to work from.

3. **Arm the stage guard, then dispatch the `implementer` agent.** Two separate shell tool calls, in order —
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/stage-active` then
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --line implement --line <slug>
   .devloop/state/stage-active` (never combine them — one Bash call chaining both with `&&`/`;`
   COUNTS as combining: `hooks/scripts/stage-guard.mjs` denies a rewrite of a live marker, so a
   single marker-write call would be denied outright under a stale marker and the agent would then
   run under whatever stage that marker names).
   <!-- hardened: named exact string (a live driver chained the clear and arm calls in one shot) -->
   While armed, the hook enforces
   the implement-stage freeze — implement may not write anything under `specs/<slug>/`. Run
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs" implementer` — a printed value becomes the
   Task call's `model` parameter; empty output means omit `model` entirely (never pass a literal
   `inherit`). Then dispatch the
   `implementer` agent via Task, passing `<slug>` **and the `heal` token if present**, and
   `feature-root=<FR>` (the absolute path; omit the argument entirely when in-tree). The agent reads
   its own bounded working set (PLAN + the SPEC criteria each task covers + the code it
   touches — plus `VERIFY.md` in heal mode) and writes code, tests, and commits. Do not read the PLAN
   or write code in this context — let the agent own that.

4. **Clear the stage guard** (`node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/stage-active`) — on the agent's normal return or
   any error, and **before** doing anything else in this step, including surfacing a REGATE line: the
   marker (and its write freeze) must never still be live once the driver acts on the discovery.
   **Then check the result.** Surface the agent's summary (tasks completed, tdd/standard split,
   commits, any risks). If the agent reports a task it could **not** drive to GREEN — or a test
   command that errors — stop and surface it; a failed task is a BLOCK, not something to paper over.
   If instead the agent returned a **`REGATE <spec-invalidating|plan-only>: …`** line, surface it
   **verbatim** and route by tier: `spec-invalidating` → tell the user to run `/devloop:discuss
   <feature-name>` and include the discovery text in the invocation; `plan-only` → tell the user to
   run `/devloop:plan <feature-name> replan` and include the discovery text. The discovery re-enters the pipeline there — do not attempt
   to build past it here.

## Handoff

State the next step: `/devloop:verify <feature-name>` (or continue via the driver). Each `tdd` task's
`test(scope)→feat(scope)` commit pair is the evidence verify checks against the PLAN's `scope=` tokens.
**A REGATE return (step 4) supersedes this handoff** — the next step is the tier's re-entry command
(`/devloop:discuss` or `/devloop:plan … replan`) with the discovery text, not verify.
Standalone only (skip under the driver): tell the user to run `/clear` (or start a new session) for
fresh context before running verify.
