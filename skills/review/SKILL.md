---
name: review
description: This skill should be used when the user wants to qualitatively audit or assess the quality of a devloop feature against its own SPEC/PLAN — when they say "review this devloop feature", "review this feature's plan", "audit this feature's implementation", "check this spec for gaps", "is this plan well-shaped", or as a completeness pass at the spec→plan seam, a quality pass at the plan→implement seam, or before ship. Delegates to the reviewer agent, which returns advisory one-line findings. Parameterized by target=plan|impl|spec (default impl); an optional bare auto token is accepted for any target but only changes behavior for target=spec (autonomous runs). Not a general code review — scoped to a devloop feature's artifacts.
argument-hint: "<feature-name> [target=plan|impl|spec] [auto]"
allowed-tools:
  - Glob
  - Task
  - Bash
  - PowerShell
---

# review — advisory quality lane (reads & judges)

This is a **thin** stage: it delegates the real work to the `reviewer` agent, which reads its own
bounded set (`specs/<slug>/` + the feature's changed code), writes durable findings to
`specs/<slug>/REVIEW.md` — and, in autonomous `target=spec` runs, also appends negative-assumption
entries to `specs/<slug>/ASSUMPTIONS.md` (see the Handoff below) — and returns the same terse
one-line findings.
`review` is the **deliberate inverse of the reasoning-blind verifier** — it *reads and judges*
whether the plan and code are well-shaped: simple, secure, idiomatic, not over-engineered, not
drifting from SPEC intent.

`review` is **advisory, never a gate.** verify enforces each seam mechanically; review advises it.
The framing: **verify : the TDD rule :: review : the simplicity/quality rules.** Surface findings —
never present them as a blocker, never let them touch the verify verdict.

## Process

1. The feature name is `$ARGUMENTS` (slash-invoked) or inferred from the conversation / asked when
   empty (model-invoked). **Slugify** it (lowercase, hyphens) → `<slug>` — never `active`,
   `heal-active`, `stage-active`, or `kill` (reserved machine-state slugs); a collision suffixes `-feature`.
   Parse an optional `target=plan|impl|spec` token from the arguments; **default `impl`**. (`target` names the
   *artifact* under review — deliberately not verify's `stage`, which only accepts `plan|impl`; the
   third value, `spec`, has no verify equivalent.) Also parse an optional bare `auto` token — it only
   matters for `target=spec` (see step 4's disclosure and the Handoff below); for `plan|impl` it is
   parsed but inert. Resolve the feature root: run
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/feature-root.mjs" <slug>` → `<FR>`. Empty output = in-tree
   (`<FR>` is the repo root; keep today's relative paths). Exit 2 = ambiguous — stop and surface the
   helper's error verbatim, never guess. A printed absolute path seats artifact reads and the agent
   dispatch there for the rest of this process.

2. **Check the precondition.** `target=spec` needs `<FR>/specs/<slug>/SPEC.md` (in-tree:
   `specs/<slug>/SPEC.md`; via Glob); if it does not
   exist, stop and tell the user to run `/devloop:spec <feature-name>` first. `target=plan|impl` need
   `<FR>/specs/<slug>/PLAN.md` (in-tree: `specs/<slug>/PLAN.md`; via Glob); if it does not exist, stop
   and tell the user to run
   `/devloop:plan <feature-name>` first — review needs a plan to judge against. (For `target=impl`,
   the "no implementation commits → run implement first" check stays in the agent's reasoning-blind
   pass — its bounded working set already holds the git log; duplicating the read here would just
   re-run it outside that context.)

3. **Arm the stage guard, then dispatch the `reviewer` agent.** Two separate shell tool calls, in order —
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/stage-active` then
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --line review --line <slug>
   .devloop/state/stage-active` (never combine them — one Bash call chaining both with `&&`/`;`
   COUNTS as combining: `hooks/scripts/stage-guard.mjs` denies a rewrite of a live marker, so a
   single marker-write call would be denied outright under a stale marker and the agent would then
   run under whatever stage that marker names).
   <!-- hardened: named exact string (a live driver chained the clear and arm calls in one shot) -->
   While armed, the hook enforces
   review's read-only contract — it may write only `specs/<slug>/REVIEW.md` and
   `specs/<slug>/ASSUMPTIONS.md`. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs" reviewer`
   — a printed value becomes the Task call's `model` parameter; empty output means omit `model`
   entirely (never pass a literal `inherit`). Then dispatch the `reviewer` agent via Task, passing `<slug>`,
   `target`, the `auto` token (when given), and `feature-root=<FR>` (the absolute path; omit the
   argument entirely when in-tree). The agent reads its own bounded working set, writes
   `specs/<slug>/REVIEW.md`, and returns findings. Do not read the PLAN/SPEC or the diff in this
   context — let the agent own that (context hygiene; the critique stays out of this conversation).

4. **Clear the stage guard** (`node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/stage-active`) — on the agent's normal return or
   any error — before doing anything else here. **Then surface the findings.** Report the agent's
   one-line findings and summary **as advisory input** — most-severe first, `Clean. Nothing to flag.`
   when empty. Never call them a gate,
   never block on them: a concern becomes a gate only by being made mechanical (promoted to a
   falsifiable SPEC `AC-N` that verify grades, or a hook that denies). The durable record is
   `specs/<slug>/REVIEW.md` (schema in `${CLAUDE_PLUGIN_ROOT}/skills/review/references/REVIEW.md`); the driver's
   plan-review→re-plan loop reads its finding count, never a verdict. **Disclosure:** under
   `target=spec auto`, the agent has already appended any unadopted findings to
   `specs/<slug>/ASSUMPTIONS.md` as negative assumptions — say so when surfacing the findings; an
   attended `target=spec` run never writes ASSUMPTIONS.md.

## Handoff

On **`target=spec`** → recommend addressing findings via a SPEC revision (a new AC, or an explicit
`## Out of scope` note — never silently), then `/devloop:plan <feature-name>`. Under `auto`, the
reviewer has already recorded any unadopted findings as negative ASSUMPTIONS entries, which ship's PR
surfacing carries forward; under attended mode, leaving a finding unaddressed here means it is simply
dropped (nothing is written on your behalf).

On **`target=plan`** → recommend addressing any findings, then `/devloop:implement <feature-name>`
(or continue via the driver). Drift and gaps are cheapest to fix now, before implementation commits —
run this alongside the mechanical `/devloop:verify <feature-name> stage=plan` coverage check.

On **`target=impl`** → this is a quality pass before `/devloop:ship <feature-name>`; address findings
at your discretion. The PR is the human checkpoint; review never blocks the ship — the `impl-verify`
PASS is the only gate there.

Standalone only (skip under the driver): tell the user to run `/clear` (or start a new session) for
fresh context before the next devloop command above.
