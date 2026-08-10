---
name: plan
description: This skill should be used when the user wants to turn a finished SPEC into an executable task plan in a devloop project — when they say "plan this", "break the spec into tasks", "write a plan", "make the implementation plan", or after spec and before implement. Delegates to the planner agent to produce a traceable specs/<slug>/PLAN.md.
argument-hint: "<feature-name> [replan]"
allowed-tools:
  - Glob
  - Task
  - Bash
  - PowerShell
---

# plan — turn the SPEC into a task plan

This is a **thin** stage: it delegates the real work to the `planner` agent, which converts the
frozen `SPEC.md` contract into a traceable, tagged `PLAN.md`. Keeping planning in the agent preserves
context hygiene — the detailed reasoning stays out of this conversation; only the summary returns.

## Process

1. The feature name is `$ARGUMENTS` (slash-invoked) or inferred from the conversation / asked when
   empty (model-invoked). **Slugify** it (lowercase, hyphens) → `<slug>` — never `active`,
   `heal-active`, `stage-active`, or `kill` (reserved machine-state slugs); a collision suffixes `-feature`. Parse an optional
   **`replan`** token from the arguments. The driver's plan-review→re-plan loop passes it when
   REVIEW.md findings warrant a revised plan; a re-gate re-entry passes it with a discovery text.
   Absent by default → a normal first plan. Keep any **discovery text** stated alongside `replan` —
   step 3 forwards it to the agent as a finding source.

   **Resolve the feature root.** Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/feature-root.mjs" <slug>`
   once, right after slugifying: its printed stdout is `<FR>`, an absolute path to a registered
   worktree; empty output means the feature is in-tree (`<FR>` = the repo root — today's paths,
   unqualified); exit code 2 means the directory exists but isn't a registered worktree — stop and
   surface `feature-root.mjs`'s own message rather than guessing a root. Every `specs/<slug>/…` path
   below is `<FR>/…` when FR resolved to a worktree. `.devloop/state/<slug>.plan.snap` and
   `config-get` calls are never FR-seated; they stay at the repo root regardless.

2. **Check the precondition.** Confirm `<FR>/specs/<slug>/SPEC.md` exists. If it does not, stop and tell
   the user to run `/devloop:spec <feature-name>` first — plan requires a contract to plan against.

3. **Dispatch the `planner` agent** via Task, passing `<slug>` **and the `replan` token if present**,
   **plus any discovery text stated with it** (the agent treats REVIEW.md and/or the discovery as
   its finding sources) **and `feature-root=<FR>`** (omit the parameter entirely when FR is
   empty/in-tree). First run `node "${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs" planner` — a
   printed value becomes the Task call's `model` parameter; empty output means omit `model` entirely
   (never pass a literal `inherit`). The agent reads its own bounded working set (SPEC +
   CONSTITUTION + ROADMAP + dependency SPECs — plus `REVIEW.md` in re-plan mode when present) and writes
   `<FR>/specs/<slug>/PLAN.md` per the schema in `${CLAUDE_PLUGIN_ROOT}/skills/plan/references/PLAN.md`. Do
   not read the SPEC or draft tasks in this context — let the agent own that.

4. **On return, check the result.** If the agent returned a **`REGATE spec-invalidating: …`** line
   (a finding only a contract change can satisfy — it stopped before emitting a plan), surface it
   **verbatim** and route: tell the user to run `/devloop:discuss <feature-name>` and include the
   REGATE line's discovery in the invocation (the planner never emits `REGATE plan-only` — it owns
   the plan). Otherwise confirm `<FR>/specs/<slug>/PLAN.md` exists and surface the agent's summary (task
   count, tdd/standard split, any coverage gaps or risks); if the agent reported a **coverage gap**
   (a SPEC criterion no task covers), stop and surface it — an orphan requirement is a BLOCK, not
   something to paper over. Run step 5's self-check before stopping: the lint confirms the gap is
   recorded under `## Coverage gaps` (an explicit named hole), never silently dropped.

5. **Self-check before declaring the plan complete** — when `<FR>/specs/<slug>/INTENT.md` exists, run
   `node ${CLAUDE_PLUGIN_ROOT}/scripts/intent-lint.mjs <FR>/specs/<slug>/INTENT.md stage=plan
   snap=.devloop/state/<slug>.plan.snap` (INTENT is
   the first arg; PLAN.md and SPEC.md are read as its siblings) — exit 0, or fix the PLAN and re-run.
   The explicit `snap=` path keeps the snap-diff checks live under worktree mode — the snap is always
   main-root (step 1's seat rule above), never derivable from the FR-seated INTENT path.
   This byte-checks the AC→task trace matrix the PLAN DoD promises: every SPEC `AC-N` must appear in
   some task's `covers=[…]` or be recorded under `## Coverage gaps`, and every id inside a `covers=[…]`
   must be a real SPEC AC. A violation means **fix the PLAN** — add the covering task or an explicit
   Coverage-gaps entry, never silently drop the criterion. The same command also byte-checks the D-join:
   every INTENT `## Decisions` `D<N>` must appear as a token in SPEC.md or PLAN.md. A `D<N>` violation
   means the decision was never carried forward — reflect it in the SPEC (a Constraints/scope line
   citing `D<N>`; route back to `/devloop:spec` if the SPEC must change) or, when it's genuinely
   plan-level, cite the `D<N>` in the relevant task line. The in-file checks above always run; a
   further task-id continuity diff also runs whenever drive's last lint-passed snapshot,
   `.devloop/state/<slug>.plan.snap`, exists — a surviving task keeps its `T<N>` and `scope=`, a
   dropped task's id retires under `## Retired tasks` instead of being reused, and new tasks number
   above the highest id ever used (live or retired). Without that snap the continuity diff skips
   silently, so a standalone run must not treat exit 0 as proof of continuity — only that no snap was
   present to check against. A violation means **fix the PLAN,
   never renumber to satisfy the lint**: restore a rebound id's prior `scope=` (or the token a
   same-id scope-drop removed), retire a genuinely-gone task under `## Retired tasks` (re-covering or
   parking its ACs elsewhere first), keep
   a task's `scope=` token on a `[tdd]`→`[standard]` flip (or retire and mint anew) rather than
   dropping it under the same id, or number a new task above the high-water mark. Retirement is
   terminal — never restore a retired id; re-plan the work under a fresh one instead. No INTENT.md (a
   standalone plan with no discuss stage) → skip the command; the driver path always has one, so the
   gate runs there.

## Handoff

**Recommended before implement (advisory, not a gate):** run `/devloop:review <feature-name>
target=plan` — a qualitative drift/quality pass — alongside the mechanical `/devloop:verify
<feature-name> stage=plan` coverage check. Drift, gaps, and over-engineering are cheapest to fix now,
while the plan is still just words and nothing is committed.
<!-- The `drive` skill wires this seam automatically (runs plan-verify as a gate + plan-review as advisory) on the driver path; this manual recommendation is for standalone /devloop:plan use. plan-review stays advisory in both paths — it never gates. -->

Then state the next step: `/devloop:implement <feature-name>` (or continue via the driver). Tasks
carry `covers=[AC-ids]`, so implement and verify trace each task back to the SPEC criteria it
satisfies. Standalone only (skip under the driver): tell the user to run `/clear` (or start a new
session) for fresh context before the next devloop command.
