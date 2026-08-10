---
name: verify
description: This skill should be used when the user wants to grade a devloop feature against its SPEC — when they say "verify this", "run verify", "check the implementation", "does this meet the spec", or after implement and before ship. Delegates to the verifier agent, which reasoning-blindly builds VERIFY.md from real test output, artifacts, and the git log. Parameterized by stage=plan|impl (default impl).
argument-hint: "<feature-name> [stage=plan|impl]"
allowed-tools:
  - Glob
  - Task
  - Bash
  - PowerShell
---

# verify — grade the feature against its SPEC (reasoning-blind)

This is a **thin** stage: it delegates the real work to the `verifier` agent, which reads its own
bounded set (SPEC + PLAN + git + real test output) and writes `specs/<slug>/VERIFY.md`. Keeping the
grade in the agent preserves context hygiene and reasoning-blindness — the implementer's narrative
never enters the judgment; only the verdict returns.

## Process

1. The feature name is `$ARGUMENTS` (slash-invoked) or inferred from the conversation / asked when
   empty (model-invoked). **Slugify** it (lowercase, hyphens) → `<slug>` — never `active`,
   `heal-active`, `stage-active`, or `kill` (reserved machine-state slugs); a collision suffixes `-feature`.
   Parse an optional `stage=plan|impl` token from the arguments; **default `impl`**. Resolve the
   feature root: run `node "${CLAUDE_PLUGIN_ROOT}/scripts/feature-root.mjs" <slug>` → `<FR>`. Empty
   output = in-tree (`<FR>` is the repo root; keep today's relative paths). Exit 2 = ambiguous — stop
   and surface the helper's error verbatim, never guess. A printed absolute path seats artifact reads
   and the agent dispatch there for the rest of this process.

2. **Check the precondition.** Confirm `<FR>/specs/<slug>/PLAN.md` (in-tree: `specs/<slug>/PLAN.md`)
   exists (via Glob). If it does not, stop
   and tell the user to run `/devloop:plan <feature-name>` first — verify needs a plan to grade
   against. (The "no implementation commits → run implement first" check for `stage=impl` stays in
   the agent's reasoning-blind pass — its bounded working set already holds the git log; duplicating
   the read here would just re-run it outside that context.)

3. **Arm the stage guard, then dispatch the `verifier` agent.** Two separate shell tool calls, in order —
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/stage-active` then
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --line verify --line <slug>
   .devloop/state/stage-active` (never combine them — one Bash call chaining both with `&&`/`;`
   COUNTS as combining: `hooks/scripts/stage-guard.mjs` denies a rewrite of a live marker, so a
   single marker-write call would be denied outright under a stale marker and the agent would then
   run under whatever stage that marker names).
   <!-- hardened: named exact string (a live driver chained the clear and arm calls in one shot) -->
   While armed, the hook enforces
   verify's read-only contract — it may write only `specs/<slug>/VERIFY.md`. Run
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs" verifier` — a printed value becomes the Task
   call's `model` parameter; empty output means omit `model` entirely (never pass a literal
   `inherit`). Then dispatch the
   `verifier` agent via Task, passing `<slug>`, `stage`, and `feature-root=<FR>` (the absolute path;
   omit the argument entirely when in-tree). The agent reads its own bounded working set
   and writes `specs/<slug>/VERIFY.md` per the schema in
   `${CLAUDE_PLUGIN_ROOT}/skills/verify/references/VERIFY.md`. Do not read the PLAN or run tests in
   this context — let the agent own that (reasoning-blindness depends on it).

4. **Clear the stage guard** (`node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/stage-active`) — on the agent's normal return or
   any error — before doing anything else here. **Then surface the verdict.** Report the agent's
   summary (verdict, AC pass/fail counts, any BLOCK / WARN / MANUAL, any reverse-trace `contradicts`
   (gating) / `unrequested` (advisory), test command used). A FAIL or any BLOCK is a real gate —
   surface it plainly, never paper over it.

## Handoff

On **PASS** → state the next step: with `stage=impl`, `/devloop:ship <feature-name>`; with
`stage=plan`, `/devloop:implement <feature-name>` (or continue via the driver). Standalone only (skip
under the driver): tell the user to run `/clear` (or start a new session) for fresh context before the
next devloop command. On **FAIL** → surface the failed ACs / BLOCK rows. Run standalone,
verify just reports them for the user to address and re-run; **under the driver, a FAIL feeds the
self-heal loop** (`skills/drive/SKILL.md` step 6a), which loops back to implement (capped 3,
no-progress-aborted).

The "ship blocked on verify PASS" gate is enforced by the **ship** stage (it reads the VERIFY
verdict), not here — verify only produces the verdict.
