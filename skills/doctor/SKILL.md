---
name: doctor
description: This skill should be used when the user wants to diagnose a devloop project's pipeline health — when they say "run doctor", "check pipeline health", "is the resume state consistent", "diagnose this feature", or invoke /devloop:doctor. Delegates to the doctor agent, which reasoning-blindly checks the resume-core machine state (.done markers, .devloop/state/active) against artifacts + git and applies only work-safe fixes with --fix. Also called by the driver pre-resume so an inconsistent state self-heals instead of dead-ending.
argument-hint: "[<feature-name>] [--fix]"
allowed-tools:
  - Read
  - Task
  - Bash
  - PowerShell
---

# doctor — diagnose pipeline health (reasoning-blind)

This is a **thin** stage: it delegates the real work to the `doctor` agent, which reads its own bounded
set (the feature's `.done` markers, `SPEC.md`/`PLAN.md`, `.devloop/state/active`, and git) via a deterministic
scanner and reports a verdict. Keeping the diagnosis in the agent preserves context hygiene — the caller
sees only the verdict + what was fixed, never the scan noise.

## Process

1. **Resolve the slug.** The invocation arguments (`$ARGUMENTS` when slash-invoked) carry the optional
   feature name plus flags. If a feature name was given (or is inferable from the conversation when
   model-invoked), slugify it (lowercase, hyphens) → `<slug>` — never `active`, `heal-active`,
   `stage-active`, or `kill` (reserved machine-state slugs); a collision suffixes `-feature`. If
   **none** was given, read `.devloop/state/active` (the in-flight pointer) and use its trimmed content as the
   slug. If there is no argument **and** no `.devloop/state/active`, stop and report: *"no active feature —
   pass a feature name (`/devloop:doctor <feature>`)."* Do not guess.

2. **Parse the flags.** `--fix` → apply the safe fixes (default off: diagnose only). `--mode auto` → the
   fail-closed pre-resume posture (default `attended`, for a human-run diagnosis). The driver passes
   `--mode auto --fix`; a human typically runs with neither, or with `--fix` to repair.

3. **Dispatch the `doctor` agent** via Task, passing `<slug>`, `mode`, whether to `fix`, and
   `feature-root=<FR>` — run `node "${CLAUDE_PLUGIN_ROOT}/scripts/feature-root.mjs" <slug>` once
   first: its printed stdout is `<FR>`; empty means in-tree, omit the parameter entirely; exit code 2
   means ambiguous — stop and surface `feature-root.mjs`'s own message rather than dispatching. Also
   run `node "${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs" doctor` first — a printed value becomes
   the Task call's `model` parameter; empty output means omit `model` entirely (never pass a literal
   `inherit`). The agent
   runs the scanner and owns the classification — do not read markers or run git in this context.

4. **On return, surface the verdict.** Report the agent's summary: the verdict (`CLEAN`/`ISSUES`/`BLOCK`),
   anything it fixed, and — for a `BLOCK` — the blocking reason and its remedy:
   - a dirty tree is **preserved**, never discarded
   - committed markers: `.devloop/state/` is already gitignored, so use `git rm --cached` on the tracked marker
   - an unresolved stale marker needs `--fix`

   Surface a `BLOCK` plainly — never paper over it.

<!-- DEFERRED(Phase 6): attended-only CLAUDE.md stewardship — doctor may propose lean root/layered-subdir CLAUDE.md refactors and carry a review-cadence staleness field; auto mode stays report-only. -->

## Handoff

Standalone, doctor just reports (and optionally repairs) — the human acts on it, then runs the
pipeline stage the verdict points to. **Under the driver**, doctor runs pre-resume
(`skills/drive/SKILL.md`): `CLEAN`/`ISSUES` lets the resume proceed against the now-consistent state;
`BLOCK` stops the resume with doctor's reason. Standalone only (skip under the driver): tell the user
to run `/clear` (or start a new session) for fresh context before the next devloop command.
