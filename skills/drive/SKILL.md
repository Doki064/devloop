---
name: drive
description: This skill should be used when the user wants to run the whole devloop pipeline for a feature end-to-end in one go — when they say "drive this feature", "run the full loop", "take this from spec to a PR", or invoke /devloop:drive <feature-name>. Sequences discuss → research → spec → plan → implement → verify autonomously — uncertainty-gated front door, the plan-verify + plan-review seam, mid-pipeline REGATE re-entry routing — and stops at the ship boundary (the human checkpoint). Each stage is also runnable standalone via /devloop:<stage>.
argument-hint: "<feature-name> [--from <path>]"
allowed-tools:
  - Skill
  - Task
  - AskUserQuestion
  - Glob
  - Read
  - Bash
  - TodoWrite
---

# drive — sequence the pipeline for one feature (the orchestrator)

The devloop driver: a **fat orchestrator** that runs the pipeline stages for one feature in order,
gating each seam on the durable artifact the stage produces — never on a stage's narration (the
same reasoning-blind principle the verifier uses). It drives `discuss → research → spec → plan →
implement → verify` autonomously — the two front-door stages are uncertainty-gated and skip
themselves when intent is already clear — wires the plan-verify + plan-review seam the stages defer
to it, routes mid-pipeline `REGATE` discoveries back to the tier that owns them, then **stops at the
ship boundary**: `ship` is `disable-model-invocation` (the human checkpoint), so drive hands off
with an instruction rather than pushing a branch itself.

Each stage remains runnable standalone (`/devloop:<stage> <feature>`); drive just sequences them.

## Inputs

`$ARGUMENTS` (slash-invoked) may carry a `--from <path>` token — foreign-spec import: parse it out
**before** slugifying, the same posture as doctor's flag parse (`skills/doctor/SKILL.md:26-28`), so
the path never corrupts the slug. `--from <path>` set → thread `<path>` to discuss at step 0a below;
absent → no import, drive runs as today. The feature name is the remainder of `$ARGUMENTS` (or
inferred from the conversation / asked when empty, model-invoked). Slugify it (lowercase, hyphens) →
`<slug>`. Pass the **raw feature name** to each stage skill (they slugify themselves identically); use
`<slug>` only for drive's own git/glob operations (branch name, `specs/<slug>/` gates, artifact commit).

## Process

Track the run with **TodoWrite** — one todo per stage below, so the sequence is visible and a
failure shows exactly where it stopped. Mark each done as its gate passes.

**Precondition — bootstrap the repo if needed, before step 1.** Drive needs a base commit to branch
from and the project durables its stages read. Check for an **unborn HEAD**
(`git rev-parse --verify --quiet HEAD` fails) **or** a **missing `ROADMAP.md`/`CONSTITUTION.md`** at
the repo root. On **either**, invoke the `init` skill (Skill tool) — hybrid-by-mode: interactive
offers to bootstrap; autonomous runs it and notifies. init scaffolds only what is missing and commits
the scaffold. It is **idempotent by artifact presence** (no `.done` marker), so both files present
**and** HEAD existing is a clean skip, not a re-scaffold. This runs **before** the pre-resume doctor
invocation below, so init's scaffold commit lands before doctor's dirty-tree scan (an untracked
scaffold would otherwise trip doctor's fail-closed BLOCK — init's own outputs feeding the signal).
After init, **re-verify** `git rev-parse --verify --quiet HEAD`; if HEAD is *still* absent, init
failed — **stop immediately** (fail closed): drive cannot branch from an unborn HEAD.

**Learn pass (brownfield reference docs, auto-refresh) — same precondition window, right after init.**
Classify the repo the same way init does (`skills/init/SKILL.md`'s deterministic floor + model-judgment
rule: production source present → brownfield; devloop's own artifacts — `specs/`, `.devloop/`,
`ROADMAP.md`, `CONSTITUTION.md`, `CLAUDE.md` — are excluded from the signal). A greenfield repo has
nothing for learn to read, so drive never invokes it there (no per-run no-op skill load).
- **No stamped `docs/learn/*.md` doc exists** (detect: Glob `docs/learn/*.md`, a stamped doc's
  line 1 starts `<!-- devloop-learn:` — the stamp contract, `skills/learn/references/LEARN.md`;
  never a bare `learn-stale` exit-code read, whose 0 also means "no stamped docs") and the repo
  classifies brownfield → invoke the `learn` skill
  (Skill tool) for a first pass. Covers both a brand-new brownfield bootstrap and a repo inited before
  this pass existed (backfill — init's brownfield report already hints at this).
- **A stamped doc exists** → run `node ${CLAUDE_PLUGIN_ROOT}/scripts/learn-stale.mjs`. Its exit code
  alone is not the trigger — read the per-doc reason it prints: invoke `learn` (refresh) iff
  `specs/<slug>/plan.done` is **absent**, **or** any doc's reason is `uncommitted`. When `plan.done` is
  present and every stale reason is `drift`/`no-stamp-parse`/`unknown-sha`, **suppress** the invoke —
  those docs are already committed (they cannot trip the pre-resume doctor's dirty-tree BLOCK below), so
  they surface instead as doctor's standalone `staleLearnDocs` advisory (`agents/doctor.md`) rather than
  re-dispatching the learner on every mid-feature resume after the planner (the docs' main consumer)
  already ran. The `uncommitted` reason bypasses the `plan.done` gate unconditionally, on any entry: an
  interrupted `/devloop:learn` pass's leaving or a disclosed hand-edit alike is safe to sweep
  (regenerable content, per the stamp contract), and the pre-resume doctor two steps below would
  otherwise BLOCK on that dirty doc with no other sweeper.
- **Both modes auto-run and notify** — no interactive ask (learn is an accelerator the pipeline runs for
  the user, not a per-run choice); the run report names what refreshed and why.
- **Learn failing** (agent error, not staleness) → **warn and continue**, never wedge: the pipeline
  degrades (the planner/implementer grep more without the reference docs) but never stops. Contrast with
  init's fail-closed stop above, which guards a genuine precondition (no base commit = cannot run at
  all) — learn is safe to continue past because it restores a clean tree on failure before returning
  (its own commit-or-restore discipline), so the pre-resume doctor two steps below never inherits its
  leavings.
- **Branch placement, disclosed:** learn's `chore(learn)` commit lands on whatever branch is current at
  entry — the base branch on a fresh run (this precondition precedes the feature-branch step below), the
  feature branch on a pre-plan resume (a cosmetic commit riding the eventual PR, accepted — regenerable
  content strands nothing if the feature is abandoned).
- **The re-gate routes deliberately re-open this trigger:** both the plan-only route and the global
  re-gate route (below, under Re-entry routing) `rm -f specs/<slug>/plan.done` as part of invalidating
  the stale markers — that re-opens the refresh window before the planner re-consumes the docs on its
  next run. Intentional, not a loop to bound further: one refresh per `plan.done`-absence window.

This check runs in the **same window as init**, for the same own-outputs reason: it must complete
(and its commit land) **before** the active-pointer write and the pre-resume doctor invocation below,
so learn's own commit never trips doctor's dirty-tree scan. Like init and the feature-branch step, it
**always runs regardless of resume entry** — a resume entering at `implement` still needs this check to
run so an interrupted learn pass (standalone or otherwise) self-heals before doctor sees the tree.

**Mark the active feature** (so a later doctor/resume knows what's mid-flight — machine state, `.devloop/`
is gitignored): `printf '%s' <slug> | node ${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs
.devloop/active` (overwrite; **no** `--once`). A nonzero exit is a **warning, not a stop** — the pointer
aids the pre-resume doctor (below) and a later resume; this run reads markers directly.
`${CLAUDE_PLUGIN_ROOT}` resolves to the plugin dir (the plugin-wide convention), so the shared
`scripts/atomic-write.mjs` is reachable from any target project.

**Pre-resume health check (doctor).** If **any** `specs/<slug>/*.done` marker exists — i.e. this is a
resume; a fresh run has none, so it pays nothing — invoke the `doctor` skill (Skill tool) with the slug,
`--mode auto --fix`, **before** computing entry. doctor reasoning-blindly checks the resume-core state
(marker/artifact consistency, dirty tree, git hygiene) and applies only work-safe fixes (deletes an
orphaned marker, clears a stale pointer — it **preserves** a dirty tree, never discards):
- **`CLEAN`/`ISSUES`** (any safe fixes applied) → continue; compute entry against the now-consistent state.
- **`BLOCK`** → **STOP** and surface doctor's reason (a dirty tree to commit/stash, committed `.done`
  markers to gitignore, or an inconsistency it could not safely repair). Do not resume over a `BLOCK` —
  this is the self-heal-or-fail-closed boundary the raw fail-closed check below used to dead-end at.

**Fresh-run reset of the heal-escalation one-shot.** On a fresh run (**no** `specs/<slug>/*.done`
marker exists — the same condition as above), `rm -f .devloop/<slug>.heal-replan`: a new drive of this
feature earns a full heal-escalation budget. That one-shot marker (written by **Heal escalation** below)
lives under `.devloop/`, so it **survives a resume** but never a fresh run.

**Re-import re-entry (revised source).** If `--from` is set **and** `specs/<slug>/IMPORT.md` already
exists, this is a re-import of a previously imported slug, not a fresh import: the revised source must
re-flow through the front door. Invalidate the front-door and downstream markers so entry recomputes to
discuss and spec re-authors against the new source: `rm -f specs/<slug>/discuss.done
specs/<slug>/research.done specs/<slug>/spec.done specs/<slug>/plan.done specs/<slug>/implement.done
.devloop/<slug>.heal-replan` — markers only, never artifacts (`IMPORT.md`/`SPEC.md` stay on disk). The
two leading markers (`discuss.done research.done`) are invalidated **on top of** the four the global
re-gate also clears, because a revised source means the front door itself must be re-evaluated, not just
the downstream contract. The trailing `.devloop/<slug>.heal-replan` resets the heal one-shot (a revised
source is a changed contract → fresh heal budget, same reason as the global re-gate). discuss then
re-runs at step 0a with the `--from <path>` already threaded (Inputs, above), Reads the revised source,
and overwrites `## Source` (its Import mode). A fresh `--from` import (no existing `IMPORT.md`) skips
this branch. The trigger is **structural, not a content diff**: passing `--from` on an already-imported
slug always forces this full front-door re-flow regardless of whether the source actually changed. A
plain **resume** of an in-flight import must therefore **omit** `--from` — an unchanged re-import is
otherwise a harmless but wasteful re-run, since discuss's guarded snapshot commit no-ops on identical
bytes. A re-import
of an already-*shipped* slug additionally surfaces via the **Revision-cycle disclosure** below.

**Resume entry — skip stages already completed.** drive is resumable by re-invocation: a run cut short
(context limit, Ctrl-C, crash) is continued by running `/devloop:drive <feature>` again. Each stage drops a
write-once `specs/<slug>/<stage>.done` marker (via the same helper) as its gate clears. Compute
**entry = the first of [discuss, research, spec, plan, implement] whose `.done` marker is absent**
(all five present → enter at step 6 to reconfirm), then **skip only the stages strictly before
`entry` and run `entry` onward** — `entry` is the sole governing rule. Do **not** skip a later stage
just because its marker happens to be present: markers are best-effort, so a lost earlier marker can
leave a non-monotonic set (e.g. `spec.done` missing but `plan.done` present); re-running from `entry`
regenerates the downstream artifacts and never runs a stage against a now-stale upstream one.
**Revision-cycle disclosure:** if `specs/<slug>/ship.done` exists and none of the five pipeline
markers are present, entry still computes to `discuss` as above — no gate, no refusal, no new logic —
but report it as a revision, not a fresh run: "previously shipped — starting a revision cycle over the
existing SPEC" (a post-archive feature has only `SPEC.md` + `ship.done` left under `specs/<slug>/`, and
discuss/spec's revise-not-replace rules take over from there).
**Marker semantics — a stated asymmetry:** `discuss.done`/`research.done` are **evaluation markers**
— they assert the stage's requirement was *evaluated and satisfied* at that point, **not** that an
artifact exists (an absent INTENT.md is the legitimate all-Clear state); spec/plan/implement markers
still imply their artifacts. Re-running discuss or research on a lost marker is safe by construction
(both stages enrich, never clobber — the no-op is the good case). **The precondition above and the
feature-branch step (step 1) always run regardless of entry** — they are idempotent and every
downstream stage needs the branch. This is a **property, not a position**: step 1 now sits just before
spec, but a resume entering at plan or implement must **still** run it. A positional "part of the
pre-spec region" reading that let resume-entry skip it would strand implement's commits on the base
branch — the exact wrong build.

**Fail-closed on inconsistent state (never skip into a missing artifact).** Before skipping a completed
stage, confirm its artifact is still on disk — applied *uniformly* by entry point:
- entry ≥ plan ⇒ `specs/<slug>/SPEC.md` must exist.
- entry ≥ implement (incl. all-present) ⇒ `SPEC.md` **and** `PLAN.md` must exist.

No rows for the front-end markers: there is no artifact whose absence invalidates `discuss.done` or
`research.done` (the evaluation-marker asymmetry above).

Any required upstream artifact missing while its `.done` marker is present → **STOP**: `inconsistent
resume state: <file> is missing but <stage>.done is present. Delete specs/<slug>/<stage>.done to force a
clean re-run` (the pre-resume doctor above normally repairs this by deleting the orphaned marker — this
is a cheap secondary guard for the case doctor was unavailable or degraded). Do not guess; do not proceed.

0a. **discuss** — invoke the `discuss` skill (Skill tool) with the feature name, plus the `--from`
    path when set (discuss Reads the file itself — never inline its content into the invocation). A
    `--from` file that does not parse as a recognized feature-spec is still imported, but as plain
    prose input to discuss, stated as such — no structured `IMPORT.md` mapping. discuss is
    interactive; its questions surface normally here (the same posture as spec below), and its own
    autonomous degrade covers headless runs — drive passes no `auto` token itself.
    Uncertainty-gating stays **inside** discuss (triage decides; all-Clear writes nothing): drive
    adds no second gate on the way in, only the artifact gate on the way out. **Gate:** if
    `specs/<slug>/INTENT.md` exists, `node ${CLAUDE_PLUGIN_ROOT}/scripts/intent-lint.mjs
    specs/<slug>/INTENT.md` must exit 0 — otherwise **stop** and surface the printed violations.
    INTENT absent is the valid all-Clear skip, not a failure.

    **Bug-lane stop.** A bug report is an ordinary feature whose INTENT happens to carry an
    `## Assessment` block (`skills/discuss/references/INTENT.md`) — no new step, no reordering. When
    `specs/<slug>/INTENT.md` carries that section, check it section-scoped, the same pattern as 0b's
    owed check below: `sed -n '/^## Assessment/,/^## /p' specs/<slug>/INTENT.md | grep -Eq
    '^[[:space:]]*-[[:space:]]+\*\*verdict:\*\*[[:space:]]*invalid|^[[:space:]]*-[[:space:]]+\*\*confidence:\*\*[[:space:]]*low'`.
    A hit → **stop and report**, here, **before the marker drop below and before drive's step-1
    branch** — zero fix commits, no branch. **Unconditional in both modes:** `route:` is *recorded
    only* — even `route: inline` still executes this pipeline path this slice, drive is never wired to
    branch on it — so with one-way routing there is no route to be conservative about, and no
    interactive override for a `low`-confidence stop: re-invoke discuss with more information instead.
    Autonomous surfaces the stop via the **Stop report** below, naming the stage (`discuss`) and the
    Assessment reason (the `verdict`/`confidence` value that tripped it). **Do not drop
    `discuss.done` on this path** — the marker asserts "requirement evaluated", and a re-drive must
    re-enter 0a and re-assess rather than resume past it straight into research with the block never
    re-checked (resume-entry skips a stage solely on its marker's presence, `:119-127` above). Any
    other Assessment (`valid`/`likely-valid-needs-repro` at `med`/`high` confidence) is a no-op here:
    fall through to the marker drop and drive's normal sequence, unchanged.

    **On pass, drop the marker:** `date -u
    +%Y-%m-%dT%H:%M:%SZ | node ${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs
    specs/<slug>/discuss.done --once` (nonzero → warn, don't stop). *(Skipped entirely when resuming
    past discuss; the global re-gate below re-runs this gate on a re-entry.)*

0b. **research** — gate **owed-then-satisfied**: ask whether research is *owed* before whether it is
    *satisfied* — `stage=research` alone cannot distinguish "no research needed" from "research
    missing", so a lint-only gate would wedge on the no-questions case.
    - **Owed?** Research is owed only when `specs/<slug>/INTENT.md` exists **and** its
      `## Questions` section holds a `route=research` entry — checked section-scoped (Bash),
      mirroring the lint's own section semantics: `sed -n '/^## Questions/,/^## /p'
      specs/<slug>/INTENT.md | grep -E '^[[:space:]]*-[[:space:]]+\*\*Q[0-9]+\*\*.*route=research'`
      (POSIX classes — `\s` is GNU-only and would silently miss on BSD grep; section-scoping
      is load-bearing: `## Answers` entries share the exact `- **Q<N>**` line prefix, so a
      whole-file grep would false-trigger on an Answer whose prose cites `route=research` and send
      drive into research with zero coverable questions). No hit, or no INTENT.md → research is
      **not owed**: skip the stage and **drop the marker** — `date -u +%Y-%m-%dT%H:%M:%SZ | node
      ${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs specs/<slug>/research.done --once` (nonzero →
      warn; the marker records "requirement evaluated", not "artifact produced").
    - **Owed:** run `node ${CLAUDE_PLUGIN_ROOT}/scripts/intent-lint.mjs specs/<slug>/INTENT.md
      stage=research`. Exit 0 (a resume where RESEARCH.md already covers the ledger) → skip the
      invocation and drop the marker. Exit 1 → invoke the `research` skill (Skill tool) with the
      feature name, then re-run that same command as the **gate**: exit 0 → drop the marker; still
      1 → **stop** and surface the violations (a researcher that cannot cover the ledger is a BLOCK
      — the skill's own re-dispatch-once rule already ran inside the invocation). *(Skipped entirely
      when resuming past research; the global re-gate below re-runs this gate on a re-entry.)*

1. **Feature branch** (must precede any implement commit). Move off the base branch so implement's
   commits don't land on it (else ship later refuses and the run yields no PR). A base commit is
   guaranteed by the precondition above; resolve the default branch the way ship does:
   `git symbolic-ref --short refs/remotes/origin/HEAD` (strip `origin/`), falling back to
   `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`. Then:
   - **default resolved & current branch == default:** move — `git switch <slug> 2>/dev/null ||
     git switch -c <slug>` (the `||` reuses a `<slug>` branch left by a prior run — drive's one
     idempotency concession, not resume).
   - **default resolved & already on a non-default branch:** use it as-is (respect a pre-created
     feature branch).
   - **default unresolvable but the repo has commits** (a **local-only repo with no remote yet** —
     no `origin/HEAD`, `gh` null): *not* un-bootstrapped. The base can't be read from a remote, so
     land on the feature branch by convention: `git switch <slug> 2>/dev/null || git switch -c
     <slug>`. ship (which needs a remote) is the human's next step — a local repo is a valid place
     to drive spec→verify.

2. **spec** — invoke the `spec` skill (Skill tool) with the feature name. spec is interactive; its
   questions surface normally here. **Gate:** confirm `specs/<slug>/SPEC.md` exists (Glob). If not,
   stop and report — spec did not produce a contract. Then, when `specs/<slug>/INTENT.md` exists,
   `node ${CLAUDE_PLUGIN_ROOT}/scripts/intent-lint.mjs specs/<slug>/INTENT.md stage=spec` must exit
   0 — otherwise **stop** and surface the printed violations (the terminal Q-join, checked
   mechanically at the seam — the same artifact-gate posture as 0a/0b; spec's own self-check is the
   stage's inner loop, this is drive's gate, and it is what confirms a re-gated revision actually
   carried the discovery). INTENT absent → nothing to join, skip the lint. **On pass, drop the marker:** `date -u
   +%Y-%m-%dT%H:%M:%SZ | node ${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs
   specs/<slug>/spec.done --once` (nonzero exit → warn, don't stop — a lost marker only re-runs spec
   next resume). *(Skipped entirely when resuming past spec.)*

2a. **Import safety gate** (fires whenever an imported or seeded IMPORT.md exists). When
    `specs/<slug>/IMPORT.md` exists, it MUST carry a `## AC mapping` section (spec writes
    one for every IMPORT.md-bearing feature) — if the section is **absent**, spec did not record
    coverage: **stop** rather than proceed (an anomaly, and a silent proceed is the
    one outcome this gate forbids). When the section is present, check it section-scoped — the same
    sed+grep dialect as 0a's bug-lane stop, no `$` end-anchor, `[[:space:]]`-tolerant, so a false STOP
    from a loose match beats a silent proceed: `sed -n '/^## AC mapping/,/^## /p'
    specs/<slug>/IMPORT.md | grep -Eq
    '^[[:space:]]*-[[:space:]]+\*\*AC-.*:\*\*[[:space:]]+(narrowed|out-of-repo)'`. A hit (a source AC
    mapped `narrowed` or `out-of-repo`, never fully `covered`) → **stop and surface the divergence to
    the user** — a source AC quietly narrowed or dropped in re-authoring must reach a human before the
    pipeline proceeds: interactive drive surfaces the clarification directly; autonomous drive stops via
    the **Stop report** below rather than assuming the narrowing is acceptable. Do not proceed to plan.
    IMPORT.md absent (no imported/seeded IMPORT.md for this slug) — or present with a `## AC mapping` that
    is entirely `covered` — is a no-op: fall through to plan, unchanged.

3. **plan** — invoke the `plan` skill (Skill tool) with the feature name. **REGATE first (return
   site 1 of 4):** if the invocation surfaces a `REGATE spec-invalidating: …` line instead of a plan
   (a first planner run can find the SPEC wrong before writing anything), route to the **global
   re-gate** (below) *before* the existence gate — otherwise the missing PLAN.md would reach
   plan-verify as a confusing anomaly. (The planner never emits `plan-only` — a plan-tier problem
   folds into the plan it owns.) **Gate:** confirm `specs/<slug>/PLAN.md` exists. The planner's own
   coverage-gap self-report is an early-exit hint; the **mechanical** plan gate is plan-verify (step 4).

4. **plan→implement seam** (the wiring this stage adds) — a **convergence-terminated re-plan loop**
   wrapping the mechanical plan-verify gate and the advisory plan-review. Track `prev_count = -1` as loop
   state. Each iteration:
   1. **plan-verify** — `verify` skill with `stage=plan`, the mechanical coverage check. **This gates:**
      an orphan-requirement / coverage BLOCK stops the run **before implement** — surface the BLOCK rows
      and stop. Do **not** drop `plan.done` here (see the terminal below): a per-iteration drop on PASS
      would let a *later* re-plan's coverage BLOCK be skipped on resume.
   2. **plan-review** — `review` skill with `target=plan`, advisory. The reviewer writes
      `specs/<slug>/REVIEW.md` and returns findings; **surface** the one-line findings (never a blocker).
   3. **Decide** — `node ${CLAUDE_PLUGIN_ROOT}/scripts/replan-decision.mjs specs/<slug>/REVIEW.md
      <prev_count>` prints one line (it re-plans only while the finding count *strictly shrinks*, which
      bounds the loop structurally — no fixed cap):
      - `replan <count>` → set `prev_count = <count>`, invoke the `plan` skill with a **`replan`** token
        (the planner reads REVIEW.md and revises PLAN.md to resolve the findings). **REGATE (return
        site 2 of 4):** if the re-plan surfaces `REGATE spec-invalidating: …` instead of a revised
        plan, route **out of the loop** to the **global re-gate** (below) — do *not* loop back to
        plan-verify, which would re-verify the unchanged stale PLAN, PASS, and silently drop the
        discovery. Otherwise **loop back to sub-step 1** — the new plan is re-verified, so a
        re-plan-introduced BLOCK is caught next iteration.
      - `continue 0 no-review` → REVIEW.md is **absent** (the reviewer failed to write it; count is
        always 0 here). Warn `review produced no REVIEW.md; continuing` and fall through to the terminal —
        advisory, never blocks.
      - `continue <count> clean|no-progress` → fall through to the terminal (findings converged, or the
        set stopped shrinking; either way review is advisory, so **continue to implement**, never stop —
        the deliberate inverse of the self-heal loop's fail-closed exhaustion in step 6a).
   **Loop terminal (any `continue`).** A `continue` is only reachable *after* this iteration's plan-verify
   PASS (a BLOCK stops the loop above), so the plan stage has cleared its gate. **Drop the marker now:**
   `date -u +%Y-%m-%dT%H:%M:%SZ | node ${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs specs/<slug>/plan.done
   --once` (nonzero → warn). The marker means *plan stage cleared incl. its gate*; dropping it only here
   (never on a per-iteration PASS) keeps a resume from skipping into implement over a re-plan's live BLOCK.
   Any findings still present are advisory (surfaced + in REVIEW.md) — they never block the seam.

5. **implement** — invoke the `implement` skill (Skill tool) with the feature name. **REGATE
   (return site 3 of 4):** if the invocation surfaces a `REGATE <spec-invalidating|plan-only>: …`
   line, route **immediately** on the tier word — `plan-only` → the **plan-only route** (below);
   `spec-invalidating` → the **global re-gate** (below). Do not fall through to verify first: that
   would only self-rescue via step 6a after a wasted verify cycle. Otherwise, if the implementer
   reports a task it could **not** drive to GREEN (or a test command that errors), **early-exit**
   here — but the true gate is the next step: a false "success" still fails verify(impl).

6. **verify (impl)** — invoke the `verify` skill with `stage=impl` (the default). **This is the
   artifact gate for the implement seam**, not the implementer's word — it reasoning-blindly grades
   real test output + git. Read `specs/<slug>/VERIFY.md`: `## Verdict` **PASS** → the seam clears; **drop
   the marker** `date -u +%Y-%m-%dT%H:%M:%SZ | node ${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs
   specs/<slug>/implement.done --once` (nonzero → warn), then go to step 7. The marker lands on verify
   PASS, not on the implementer returning — implement isn't "done" until GREEN.
   **On FAIL or any BLOCK**, branch on how this run reached step 6:
   - **Resumed with `implement.done` already present** (entered here without running implement this
     invocation): this is a **regression** — the marker asserts the feature *was* GREEN, so a FAIL is a
     broken premise, not a fresh failure. **STOP** (fail-closed): `previously-completed feature now fails
     verify — state changed under resume; inspect, or delete specs/<slug>/implement.done to re-heal`. Do
     **not** silently re-enter the heal loop (auto-healing would misreport a lost-commits regression as a
     re-plan coverage gap).
   - **Otherwise** (implement ran this invocation, `implement.done` absent) → enter the **self-heal
     loop** (6a). Implement is not yet done, so a FAIL is a fresh failure to heal.

6a. **Self-heal loop** (replaces the Phase-1 report-and-stop). Compute the **failing set** = the
    VERIFY.md `## Trace matrix` rows whose `result` is **not** `PASS`/`MANUAL`, plus any BLOCK rows
    under `## Unmapped`. Then loop, **cap 3 attempts**:
    1. **Arm the guard** — `mkdir -p .devloop && : > .devloop/heal-active` (rewrite it fresh each
       attempt; its mtime is the guard's liveness signal). While it exists the `heal-guard` hook
       freezes the SPEC + this feature's tests, so the re-implement can change **only code** — it
       cannot reward-hack the reasoning-blind verifier by weakening a test.
    2. **Re-implement in heal-mode** — invoke the `implement` skill with a **`heal`** token. The
       implementer reads VERIFY.md's failing rows, fixes the code, and commits each fix as
       `feat(<scope>)`. **If it returns stop-and-surface (return site 4 of 4)** — a heal-mode BLOCK
       carries a `REGATE` line naming its tier: `plan-only` (e.g. a failing AC with **no committed
       test** — a coverage/plan gap it must not paper over) or `spec-invalidating` (the only
       possible fix is a test/SPEC change) — first disarm the guard (`rm -f .devloop/heal-active`,
       sub-step 3's every-exit rule), then route on the tier word: `plan-only` → the **heal
       escalation** (below — one automatic re-plan, at most once per feature); `spec-invalidating` →
       the **global re-gate** (below). Do not re-verify first. A stop-and-surface return carrying
       **no** REGATE line (e.g. a fix that cannot reach GREEN) → disarm the guard and **stop** via the
       **Stop report** (below), reporting it verbatim — distinct from a no-progress abort, and not
       escalated: the implementer gave up without a tier, so there is nothing to auto-route.
    3. **Disarm the guard** — `rm -f .devloop/heal-active`, on **every** path out of the attempt
       (normal and error), so a later standalone `implement` never inherits a stale freeze.
    4. **Re-verify** — invoke `verify stage=impl` again; recompute the failing set from the new
       VERIFY.md. `## Verdict` **PASS** → healed; **drop `implement.done`** (same command as step 6),
       then go to step 7. New failing set **not a strict subset**
       of the previous (it didn't shrink) → **no-progress abort**: a **notified stop** (the **Stop
       report** below) with the still-failing rows — a stagnant or growing set is the fail-closed
       signal, deliberately *not* escalated (escalation is the cap's job; a mixed set with one
       un-healable AC surfaces the whole set here). Otherwise loop, up to the cap.
    **Exhausted** (3 attempts, still failing) → the loop gave up in-place → **heal escalation**
    (below): classify the residual failure and route it once. Always leave `.devloop/heal-active`
    cleared when the loop ends.

**Heal escalation** (the self-heal loop gave up in-place — reached from 6a's cap-3 **Exhausted**
terminal, and the routing target for return site 4's `plan-only`). The steal from superpowers' "3+
failed fixes → question the architecture": **one automatic re-plan, then stop**. `.devloop/heal-active`
is already cleared (6a sub-step 3) before you arrive here.
1. **Get the tier** — drive routes by the tier word only; the *implementer* classifies (same division
   of labor as return site 4):
   - **From return site 4** the tier is already in hand (its `REGATE <tier>:` line) — use it, skip to 2.
   - **From cap-3 Exhausted** no REGATE was surfaced (a proactive one would have routed via return site
     4 before the cap). Invoke the `implement` skill with the **`heal`** token and an explicit
     *classify-only* instruction: heal is exhausted after 3 attempts, the failing rows are `<the
     failing set>`, **do not attempt further fixes or commits** — return the single `REGATE
     <plan-only|spec-invalidating>: <discovery + evidence> — <what it invalidates>` line the driver
     will route on (its Heal-mode / Edge-cases contract already defines exactly these two lines). No
     guard is armed: the pass writes nothing.
2. **Route by the tier word** (quote the REGATE line **verbatim** in every report — drive splits on
   nothing inside it):
   - **`spec-invalidating`** → the **global re-gate** (below). The contract itself is in doubt; the
     global re-gate's ledger-`cmp` no-progress abort (and the front door's own headless degrade) bound
     it — the "wider radius stops immediately" path needs no heal-specific counter, so this rider adds
     none there.
   - **`plan-only`** → **one automatic re-plan, at most once per feature**, gated on
     `.devloop/<slug>.heal-replan`:
     - **absent** → the *first* heal-escalation re-plan. Record it, then re-plan **silently** (no chat
       notification — the auto re-gate's durable trace is the revised `PLAN.md` the plan-only route
       writes, plus this marker; a chat line would bury under the run's output): `date -u
       +%Y-%m-%dT%H:%M:%SZ | node ${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs
       .devloop/<slug>.heal-replan` (nonzero → warn, don't stop), then take the **plan-only route**
       (below) with the REGATE line's discovery text.
       <!-- ponytail: one-shot, hardcoded 1 — deterministic, worst case two implement+verify+heal
            cycles. Heal cycles are expensive with no clean strict-progress metric, so decision 4 chose
            this over a counted N-shot or the ledger no-progress bound. Upgrade to a counter written
            under the same marker if two cycles ever proves too few. -->
     - **present** → the *second* heal escalation, after the auto re-plan already ran → **always stop,
       actively** (the **Stop report** below): one auto re-plan didn't clear it, so a human decides.
       Do **not** re-plan again. Durable record: the marker (present) + `specs/<slug>/VERIFY.md`'s
       failing rows. Next command in the report: fix the underlying issue then re-run
       `/devloop:drive <feature>` — or `rm .devloop/<slug>.heal-replan` to grant one more auto re-plan.

**Marker lifecycle — `.devloop/<slug>.heal-replan`.** Machine state (`.devloop/` is
gitignored-equivalent, and doctor treats it as machine-noise, so this needs no doctor or gitignore
change). Existence = "the one heal-escalation auto re-plan for this feature has been consumed."
- **Written** — in the `plan-only`/absent branch above.
- **Survives a resume** — never cleared while any `specs/<slug>/*.done` marker is present.
- **Reset** — on a genuine **global re-gate** (step 1 below rm's it — a changed contract earns a
  fresh heal budget) and at the top of a **fresh run** (the Fresh-run reset above).

Markers only, never artifacts.

**Plan-only route** (from return sites 3 and 4 — the implementer's `REGATE plan-only`; the planner
never emits it). The SPEC holds; the PLAN is invalidated. Quote the REGATE line **verbatim** when
reporting — drive reads only its tier word and treats the rest as prose (nothing splits on the
interior ` — `):
1. **Invalidate the plan-stage markers:** `rm -f specs/<slug>/plan.done specs/<slug>/implement.done`
   (`implement.done` is normally absent — it drops only on verify PASS — but a non-monotonic resume
   set can leave a stale one; markers only, never artifacts).
2. **Re-plan:** invoke the `plan` skill with the **`replan`** token **plus the REGATE line's
   discovery text** (the planner's dual-source re-plan: REVIEW.md and/or the invocation discovery,
   fail-closed on neither).
3. **Re-enter the step-4 seam loop** afresh (`prev_count = -1`) and continue forward from there —
   `plan.done` re-drops at that loop's terminal as normal.

**Global re-gate** (from return sites 1–4 — any `REGATE spec-invalidating`). The contract itself is
in doubt; fold the discovery back through the front door. Quote the REGATE line **verbatim** in every
report (same prose rule as above):
1. **Invalidate the stale markers:** `rm -f specs/<slug>/spec.done specs/<slug>/plan.done
   specs/<slug>/implement.done .devloop/<slug>.heal-replan` — markers only, never artifacts (doctor's
   own fix idiom; SPEC.md and PLAN.md stay on disk for the revision path). The trailing
   `.devloop/<slug>.heal-replan` resets the heal-escalation one-shot: a changed contract earns a fresh
   heal budget. `discuss.done`/`research.done` **stay**: the front
   door was evaluated, and the re-entry below re-evaluates it anyway.
2. **Snapshot the ledger** for the progress check: `mkdir -p .devloop`, then copy
   `specs/<slug>/INTENT.md` and `specs/<slug>/ASSUMPTIONS.md` — each *if present* — to snapshot
   copies under `.devloop/`.
3. **Re-enter discuss** — invoke the `discuss` skill (Skill tool) with the feature name **and the
   REGATE line's discovery text** (discuss records it as triage evidence — its blocklist carve-out).
   Then re-run the **step-0a gate** (bare lint; the `--once` marker re-drop is a silent no-op since
   `discuss.done` still exists) and the **step-0b research gate**.
4. **No-progress abort — the `cmp` is the loop bound.** Compare each snapshot against its live file
   by byte **identity** (`cmp`), not length. Absent on both sides means unchanged; absent → present
   means progress. If INTENT.md and ASSUMPTIONS.md are both unchanged after the re-entry, the ledger
   recorded nothing new (discuss's already-recorded dedup dropped a repeat discovery) → **stop** and
   surface: the same discovery is cycling without the ledger moving. This bound is the deliberate
   sibling of replan-decision's strictly-shrinking rule and the heal loop's no-progress abort. The
   ≤10-Q budget bounds Q-growth, so no separate re-gate counter exists. Remove the snapshot copies
   either way.
5. **Continue forward from spec** — step 2 (the spec skill's revise-not-replace rules take over on
   the SPEC.md still on disk) → step 3 → the step-4 seam → step 5 → step 6. Step 1 (the feature
   branch) is already established — its always-run checkout is an idempotent no-op mid-re-gate. Each
   marker re-drops only at its stage's normal gate — no special-case drops here.

7. **Commit the process artifacts** (before handing off to ship). spec/plan write inline and the
   implementer commits only code+tests, so `SPEC.md`/`PLAN.md`/`VERIFY.md` are still uncommitted —
   ship's PR body links to `specs/<slug>/SPEC.md`, which must be in git history to resolve. Commit
   them onto the feature branch — **never `git add specs/<slug>` bare**, so the `*.done` resume
   markers (machine-local skip-hints) are not swept into git history where a clone would see them and
   skip stages it never ran. The add **scope is policy-conditional** on the project's process-docs
   retention directive, checked with the pinned cross-builder grep (byte-identical to the line ship's
   archive step quotes — POSIX classes, do not reformat or wrap):
   `grep -Eiq '^[[:space:]]*([0-9]+\.[[:space:]]*)?Process docs:[[:space:]]*keep[[:space:]]*$' CONSTITUTION.md`
   - **Grep matches** (CONSTITUTION.md carries the verbatim `Process docs: keep` principle) — today's
     behavior, unchanged: `git add specs/<slug>/*.md && git diff --cached --quiet || git commit -m
     "docs(<slug>): pipeline artifacts"`.
   - **Otherwise** (default — CONSTITUTION.md absent, silent, or only a prose variant; prose variants
     are **not** honored, this is a deterministic check, never a model judgment) — **archive mode,
     SPEC.md only**: `git add specs/<slug>/SPEC.md && git diff --cached --quiet || git commit -m
     "docs(<slug>): pipeline artifacts"`. ship's PR body links `specs/<slug>/SPEC.md`, so it must
     reach git history regardless of policy; the other process docs (INTENT/RESEARCH/PLAN/VERIFY/
     REVIEW/ASSUMPTIONS) are ephemeral in archive mode — retained only when the CONSTITUTION directive says
     so, and otherwise swept by ship to a machine-local `.devloop/archive/` after the push succeeds.

   Either branch keeps the same **`git diff --cached --quiet ||` guard**, which makes the commit
   idempotent (a resume that re-enters here with nothing new to commit is a no-op, not a `git commit`
   error), and the same **`docs(` type, never `feat(`** — the TDD hook only scrutinizes `feat(<scope>):`
   subjects. (This runs *after* verify so it never pollutes the verifier's git-log TDD-pair scan.)
   *(init writes the `specs/**/*.done` + `.devloop/` gitignore entries at bootstrap; doctor flags
   committed markers as a git-hygiene finding.)*

8. **Stop at the ship boundary.** Do **not** invoke ship — it is `disable-model-invocation` by
   design (pushing the branch + opening the PR is the human checkpoint). Report that the feature is
   verified and ready, and instruct per the Handoff below: run `/clear` (or start a new session) for
   fresh context, then `/devloop:ship <feature-name>` to push the branch and open the PR.

**Stop report (the shared unattended-run stop notification — not heal-specific).** Whenever drive
halts, emit **one clearly-delimited final report**:
- **What stopped** — the stage.
- **Why** — the artifact / BLOCK / failing rows, or the `REGATE` line verbatim.
- **The next command** — to resume or repair.
- **The durable record** — the user can find later (the `specs/<slug>/*.done` markers already
  on disk, `specs/<slug>/VERIFY.md`, and any `.devloop/` state such as `.devloop/<slug>.heal-replan`).

This report *is* drive's terminal response, so it is always surfaced — an unattended user learns the
pipeline halted from it and can reconstruct it later from the durable record; no separate `STOPPED`
artifact is written. A silent stop is the one thing forbidden. (The auto re-gate is the deliberate
inverse: silent in chat, its trace living in the durable record — see **Heal escalation**.)

**On any stage failure** (a missing artifact, a BLOCK, a task that won't go GREEN, or a verify FAIL the
self-heal loop could not clear): emit the **Stop report** above — **which stage** stopped the run and
the artifact/BLOCK/failing rows behind it — then stop. Do **not** blind-retry a stage — re-running a deterministic stage on
*unchanged* inputs just re-fails. The principled re-runs all happen on *changed* inputs and are
bounded with a no-progress abort:
- **The re-plan loop** (step 4) — re-runs plan on revised REVIEW.md findings, bounded by strict
  finding-count decrease; advisory, so it *continues* on no-progress.
- **The self-heal loop** (step 6a) — re-implements from VERIFY.md failing rows, capped at 3; a gate,
  so it *stops* on no-progress. Cap-exhaustion escalates once via **Heal escalation** — one automatic
  plan-only re-plan per feature, then a notified stop.
- **The REGATE re-entries** (the plan-only route and the global re-gate) — re-run stages on a
  recorded discovery; the global path is bounded by the ledger-`cmp` no-progress abort.

Everything else fails closed rather than blind-retrying.
<!-- Resume core + doctor built: `.done` markers (atomic write via scripts/atomic-write.mjs),
     `.devloop/active` pointer, resume-entry, fail-closed on inconsistent state, and the pre-resume doctor
     (marker/artifact consistency + safe-fix, dirty-tree preserve + fail-closed-unattended, git hygiene).
     DEFERRED(Phase 5): PROGRESS.md (a derived per-task snapshot) + PreCompact checklist flush — polish
     over an already-working git-based resume; no consumer yet. -->

## Handoff

Terminal state is **"verified PASS, ready to ship"** — drive stops one deliberate step short of the
side effect. Tell the user: run `/clear` (or start a new session) for fresh context, then
`/devloop:ship <feature-name>`; the PR is the checkpoint. If verify carried any `MANUAL` named-hole
rows, name them so the shipper knows what the PR will surface.
