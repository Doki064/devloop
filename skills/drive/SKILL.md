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
  - PowerShell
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
**before** slugifying, the same posture as doctor's flag parse (`skills/doctor/SKILL.md`), so
the path never corrupts the slug. `--from <path>` set → thread `<path>` to discuss at step 0a below;
absent → no import, drive runs as today. The feature name is the remainder of `$ARGUMENTS` (or
inferred from the conversation / asked when empty, model-invoked). Slugify it (lowercase, hyphens) →
`<slug>` — never `active`, `heal-active`, `stage-active`, or `kill` (reserved machine-state slugs); a
collision suffixes `-feature`. Pass the **raw feature name** to each stage skill (they slugify themselves identically); use
`<slug>` only for drive's own git/glob operations (branch name, `specs/<slug>/` gates, artifact commit).
<!-- DEFERRED(Phase 6): concurrent features — per-slug worktrees make parallel drives possible; the
     singleton markers (stage-active, heal-active, active) still serialize; lift when a per-slug
     marker design lands. -->

## Process

Track the run with **TodoWrite** — one todo per stage below, so the sequence is visible and a
failure shows exactly where it stopped. Mark each done as its gate passes.

**The kill switch overrides every step below.** If any tool call comes back denied with a reason
naming the devloop kill switch (`hooks/scripts/kill-switch.mjs`'s "devloop kill switch is armed"
reason), stop immediately: emit the **Stop report** below, reporting that the kill switch is armed,
and do nothing else — never retry the call, never investigate or work around the denial, and write
no markers, not even to clear one.

**Clear any stale stage guard, unconditionally, before anything else.** `node
"${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/stage-active` — a crashed
verify/review/implement/ship run can leave this marker live,
and both init's scaffold commit and the learn pass below invoke skills that **write**; a stale marker
would deny those writes under the crashed stage's policy and wedge drive at its own fail-closed init
stop below. Runs first, unconditionally, on every entry — fresh or resume.

**Precondition — bootstrap the repo if needed, before step 1.** Drive needs a base commit to branch
from and the project durables its stages read. Check for an **unborn HEAD**
(`git rev-parse --verify --quiet HEAD` fails) **or** a **missing
`.devloop/ROADMAP.md`/`.devloop/CONSTITUTION.md`**. On **either**, invoke the `init` skill (Skill
tool) — hybrid-by-mode: interactive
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
`CLAUDE.md` — are excluded from the signal). A greenfield repo has
nothing for learn to read, so drive never invokes it there (no per-run no-op skill load).
- **No stamped `docs/learn/*.md` doc exists** (detect: Glob `docs/learn/*.md`, a stamped doc's
  line 1 starts `<!-- devloop-learn:` — the stamp contract, `skills/learn/references/LEARN.md`;
  never a bare `learn-stale` exit-code read, whose 0 also means "no stamped docs") and the repo
  classifies brownfield → invoke the `learn` skill
  (Skill tool) for a first pass. Covers both a brand-new brownfield bootstrap and a repo inited before
  this pass existed (backfill — init's brownfield report already hints at this).
- **A stamped doc exists** → run `node "${CLAUDE_PLUGIN_ROOT}/scripts/learn-stale.mjs"`. Its exit code
  alone is not the trigger — read the per-doc reason it prints: invoke `learn` (refresh) iff
  `.devloop/state/<slug>/plan.done` is **absent**, **or** any doc's reason is `uncommitted`. When `plan.done` is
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
  entry — the precondition window is main-root by design, before step 1's worktree/branch seam. In
  worktree mode the feature branch is never checked out in the main tree (step 1 creates a separate
  worktree without touching the main tree's HEAD), so the commit always lands on whatever branch the
  user already had checked out, fresh run or resume alike — the "feature branch on a pre-plan resume"
  arm below is dead in this mode. With `worktree: off` (or the step-1 in-tree degrade), today's
  behavior holds unchanged: the base branch on a fresh run, or the feature branch on a pre-plan resume
  (a cosmetic commit riding the eventual PR, accepted — regenerable content strands nothing if the
  feature is abandoned).
- **The re-gate routes deliberately re-open this trigger:** both the plan-only route and the global
  re-gate route (below, under Re-entry routing) clear `.devloop/state/<slug>/plan.done` (`node
  "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/<slug>/plan.done`) as part of invalidating
  the stale markers — that re-opens the refresh window before the planner re-consumes the docs on its
  next run. Intentional, not a loop to bound further: one refresh per `plan.done`-absence window.

This check runs in the **same window as init**, for the same own-outputs reason: it must complete
(and its commit land) **before** the active-pointer write and the pre-resume doctor invocation below,
so learn's own commit never trips doctor's dirty-tree scan. Like init and the feature-root step, it
**always runs regardless of resume entry** — a resume entering at `implement` still needs this check to
run so an interrupted learn pass (standalone or otherwise) self-heals before doctor sees the tree.

**Mark the active feature** (so a later doctor/resume knows what's mid-flight — machine state, `.devloop/state/`
is gitignored): `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --line <slug>
.devloop/state/active` (overwrite; **no** `--once`). A nonzero exit is a **warning, not a stop** — the pointer
aids the pre-resume doctor (below) and a later resume; this run reads markers directly.
`${CLAUDE_PLUGIN_ROOT}` resolves to the plugin dir (the plugin-wide convention), so the shared
`scripts/atomic-write.mjs` is reachable from any target project.

**Resolve the feature root (FR).** `node "${CLAUDE_PLUGIN_ROOT}/scripts/feature-root.mjs" <slug>` —
read-only, three-state: prints the absolute worktree path when one is already registered for this
slug; prints nothing (exit 0) when none exists — FR is the repo root, in-tree, today's behavior;
exits 2 with an error on its stderr when the directory exists but is not a registered worktree —
**STOP** immediately and surface that line verbatim, before anything else below (never guess, never
fall back to in-tree). `<FR>` from here on means this resolved value; the pre-resume doctor below,
the marker↔artifact continuity check, the fail-closed artifact STOP, and the resume-entry computation
all read FR-seated `specs/<slug>/` paths against it. Step 1 (in whichever position it runs — its
numbered position, or the `--from` early position below) may create or attach a worktree; when it
does, **its printed path becomes FR for the rest of the run**, superseding this initial resolution
for every stage from that point on.

**Pre-resume health check (doctor).** If **any** `.devloop/state/<slug>/*.done` marker exists — i.e. this is a
resume; a fresh run has none, so it pays nothing — invoke the `doctor` skill (Skill tool) with the slug,
`--mode auto --fix`, passing `feature-root=<FR abs path>` (omit when in-tree), **before** computing
entry. In worktree mode doctor grades the feature root, or nothing when none is registered — never
the user's tree (the mechanism lives in `doctor-scan.mjs`, no drive-side logic). doctor reasoning-blindly checks the resume-core state
(marker/artifact consistency, dirty tree, git hygiene) and applies only work-safe fixes (deletes an
orphaned marker, clears a stale pointer — it **preserves** a dirty tree, never discards):
- **`CLEAN`/`ISSUES`** (any safe fixes applied) → continue; compute entry against the now-consistent state.
- **`BLOCK`** → **STOP** and surface doctor's reason (a dirty tree to commit/stash, tracked
  `.devloop/state/` files to `git rm --cached` (the fence already ignores them, so a tracked one was
  force-added), or an inconsistency it could not safely repair). Do not resume over a `BLOCK` —
  this is the self-heal-or-fail-closed boundary the raw fail-closed check below used to dead-end at.

**Fresh-run reset of the re-plan one-shots.** On a fresh run — **no** `.devloop/state/<slug>/*.done` marker
**other than `ship.done`** exists (the pre-resume-doctor condition above, with `ship.done` carved
out: a shipped feature entering a **revision cycle** has that marker and nothing else, and it earns
a fresh budget exactly like a never-driven feature) — `node
"${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/<slug>.heal-replan
.devloop/state/<slug>.plan-replan .devloop/state/<slug>.plan.snap .devloop/state/<slug>.base`: a new
drive of this feature earns a full heal-escalation budget, a full plan-only re-plan budget, a fresh
T-id continuity baseline (no snap to diff against, so the next plan gate's snap-diff checks skip
silently until a lint-passing plan lands again), and a fresh branch-point ref (`.base` absent until
step 1's branch-create path below records it again for this cycle). The two re-plan one-shots (written by
**Heal escalation** and **return site 3** below), the snap (written by the plan gate's
`atomic-write.mjs --from` on PASS, step 4 sub-step 1 below), and `.base` (written by step 1's branch-create path below) all live under
`.devloop/state/`, so they **survive a resume** but never a fresh run.

**Import runs (`--from`) — guard the source, then branch first.** When `--from` is set (a fresh
import or a re-import alike), **guard the source path first** — check with Read (or Glob) that
`<path>` exists and is readable; missing or
unreadable (a typo'd `--from`) → **stop and surface** via the **Stop report** below with **no marker
touched, nothing invalidated**. discuss's degrade writes nothing on an unreadable source, so the
silent pass this guard forbids takes a different shape per mode: on a **fresh** import nothing is
imported at all while the run proceeds as an ordinary feature (no `## Source`, no `## AC mapping` —
the step-2a gate has nothing to fire on); on a **re-import** the stale prior `## Source` survives for
spec to re-author from and that same gate to pass on. Then **run step 1 now, before 0a** — the full
procedure below (the toggle consult, worktree-start or branch-start, and the FR update), not just a
branch switch: an import run's very first stage commits a durable artifact (discuss's `## Source`
snapshot), and that commit belongs on the feature branch or worktree, not the base branch/tree. Non-`--from` runs
leave step 1 in its numbered position after 0b, preserving the bug lane's stop-before-any-branch
invariant. Step 1 is a **property, not a position** (**Resume entry** below), so running it here
changes nothing else about it — including its FR update: 0a onward in an import run reads and writes
FR-seated `specs/<slug>/` paths from this seam on. **Disclosed consequence:** an assessed-`invalid` bug arriving *via*
`--from` therefore branches *before* 0a's verdict stop — a cheap stray branch on a path that is
committed-artifact-bearing by design; disclosed, not silent. The precondition window above stays
first and untouched: a branch cannot exist on an unborn HEAD, and the pre-resume doctor must grade
the pre-branch state.

**Re-import re-entry (revised source).** If `--from` is set **and** `<FR>/specs/<slug>/IMPORT.md` already
exists, this is a re-import of a previously imported slug, not a fresh import: the revised source must
re-flow through the front door. After step 1's branch (above), invalidate the front-door and
downstream markers so entry recomputes to
discuss and spec re-authors against the new source: `node
"${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/<slug>/discuss.done
.devloop/state/<slug>/research.done .devloop/state/<slug>/spec.done .devloop/state/<slug>/plan.done
.devloop/state/<slug>/implement.done
.devloop/state/<slug>.heal-replan .devloop/state/<slug>.plan-replan` — markers only, never artifacts
(`IMPORT.md`/`SPEC.md` stay on disk). The
two leading markers (`discuss.done research.done`) are invalidated **on top of** the five the global
re-gate also clears, because a revised source means the front door itself must be re-evaluated, not just
the downstream contract. The two trailing `.devloop/state/` one-shots reset the heal-escalation and
plan-only re-plan budgets (a revised source is a changed contract → fresh budgets, same reason as the
global re-gate). `.devloop/state/<slug>.import-ack` is deliberately **not** in this list: it is keyed on the
`IMPORT.md` hash, which a real re-import changes anyway (its lifecycle below). discuss then
re-runs at step 0a with the `--from <path>` already threaded (Inputs, above), Reads the revised source,
and overwrites `## Source` (its Import mode). Discuss's own re-import step clears the downstream
subset of these markers itself (the `## Source` writer invalidates its consumers, covering the
standalone-discuss path) — idempotent with this list, which has already cleared them here. A fresh `--from` import (no existing `IMPORT.md`) skips
this branch. The trigger is **structural, not a content diff**: passing `--from` on an already-imported
slug always forces this full front-door re-flow regardless of whether the source actually changed. A
plain **resume** of an in-flight import must therefore **omit** `--from` — an unchanged re-import is
otherwise a harmless but wasteful re-run, since discuss's guarded snapshot commit no-ops on identical
bytes. A re-import
of an already-*shipped* slug additionally surfaces via the **Revision-cycle disclosure** below.

**Resume entry — skip stages already completed.** drive is resumable by re-invocation: a run cut short
(context limit, Ctrl-C, crash) is continued by running `/devloop:drive <feature>` again. Each stage drops a
write-once `.devloop/state/<slug>/<stage>.done` marker (via the same helper) as its gate clears. Run the
**Marker↔artifact continuity check below FIRST** — it prunes the marker set this computation reads.
Then compute
**entry = the first of [discuss, research, spec, plan, implement] whose `.done` marker is absent**
(all five present → enter at step 6 to reconfirm), then **skip only the stages strictly before
`entry` and run `entry` onward** — `entry` is the sole governing rule. Do **not** skip a later stage
just because its marker happens to be present: markers are best-effort, so a lost earlier marker can
leave a non-monotonic set (e.g. `spec.done` missing but `plan.done` present); re-running from `entry`
regenerates the downstream artifacts and never runs a stage against a now-stale upstream one.
**Revision-cycle disclosure:** if `.devloop/state/<slug>/ship.done` exists and none of the five pipeline
markers are present, entry still computes to `discuss` as above — no gate, no refusal, no new logic —
but report it as a revision, not a fresh run: "previously shipped — starting a revision cycle over the
existing SPEC" (a post-archive feature has only `SPEC.md` (+ `IMPORT.md` when imported) left under
`<FR>/specs/<slug>/` — ship removed the prior worktree after the push, so FR here resolves in-tree
until step 1 creates a fresh one for the revision — with `ship.done` under `.devloop/state/<slug>/`, and
discuss/spec's revise-not-replace rules take over from there).
**Marker semantics — a stated asymmetry:** `discuss.done`/`research.done` are **evaluation markers**
— they assert the stage's requirement was *evaluated and satisfied* at that point, **not** that an
artifact exists (an absent INTENT.md is the legitimate all-Clear state); spec/plan/implement markers
still imply their artifacts. Re-running discuss or research on a lost marker is safe by construction
(both stages enrich, never clobber — the no-op is the good case). **The precondition above and the
feature-root step (step 1) always run regardless of entry** — they are idempotent and every
downstream stage needs the branch (or worktree, in worktree mode). This is a **property, not a position**: step 1 sits just before
spec — except on `--from` runs, where it precedes 0a (**Import runs** above) — but a resume entering
at plan or implement must **still** run it. A positional "part of the
pre-spec region" reading that let resume-entry skip it would strand implement's commits on the base
branch — the exact wrong build.

**Marker↔artifact continuity (hash-stamped markers).** Before honoring a present marker, verify it
still points at the artifact it certified — `discuss.done` (only when it was stamped, i.e. INTENT.md
existed at write time), `spec.done`, and `plan.done` carry a first-line `artifact=<sha1>` stamp
written at their marker-write sites below (against INTENT.md/SPEC.md/PLAN.md respectively);
`research.done` and `implement.done` never stamp (the evaluation-marker asymmetry above; implement has
no single artifact). For each stamped marker present, compare its stamp to the artifact's current
hash: `node "${CLAUDE_PLUGIN_ROOT}/scripts/hash-match.mjs" stamp .devloop/state/<slug>/<stage>.done
<FR>/<artifact>` — **exit 0** → still matches; **exit 3** → the marker carries no `artifact=` stamp at
all (a pre-stamping run, or an unstamped evaluation marker), so skip this check entirely and clear
nothing — existence-only, back-compat fail-open; **any other nonzero** (1 = a real mismatch, 2 = the
marker or artifact unreadable) → treat as a mismatch. A
mismatch → clear that marker **and every marker downstream of it**, in one `state-clear.mjs` call:
`discuss.done` drops
`research.done spec.done plan.done implement.done`; `spec.done` drops `plan.done implement.done`;
`plan.done` drops `implement.done` (this downstream mapping is byte-mirrored by doctor's own parity
extension, `scripts/doctor-scan.mjs`, builder B). This
mismatch-driven clear runs **before** the fail-closed inconsistency STOP below, so a stamped marker
whose artifact drifted self-cleans here rather than ever reaching that STOP — the STOP survives only
for unstamped markers. Compute **entry** (above) from the resulting, possibly-reduced marker set.

**Fail-closed on inconsistent state (never skip into a missing artifact).** Before skipping a completed
stage, confirm its artifact is still on disk — applied *uniformly* by entry point:
- entry ≥ plan ⇒ `<FR>/specs/<slug>/SPEC.md` must exist.
- entry ≥ implement (incl. all-present) ⇒ `SPEC.md` **and** `PLAN.md` must exist.

No rows for the front-end markers **as unstamped evaluation markers**: there is no artifact whose
absence invalidates an unstamped `discuss.done` or `research.done` (the evaluation-marker asymmetry
above). The one exception is a *stamped* `discuss.done` (INTENT.md existed at write time): its absent
artifact is already caught by the hash-continuity check above, which clears it before this STOP is
ever reached — not a new row here. The same holds for the two rows listed: a *stamped* `spec.done`/
`plan.done` with a missing artifact is a hash-match IO error → mismatch → already cleared above, so
these rows fire only on pre-slice unstamped markers.

Any required upstream artifact missing while its `.done` marker is present → **STOP**: `inconsistent
resume state: <file> is missing but <stage>.done is present. Delete .devloop/state/<slug>/<stage>.done to
force a clean re-run` (the pre-resume doctor above normally repairs this by deleting the orphaned marker — this
is a cheap secondary guard for the case doctor was unavailable or degraded). Do not guess; do not proceed.
When the missing artifact is PLAN.md, the stop report also names `node
"${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/<slug>.plan.snap` — the re-run
replans from scratch, and the next plan gate would otherwise diff it against the stale snap.

0a. **discuss** — invoke the `discuss` skill (Skill tool) with the feature name, `feature-root=<FR
    abs path>` (omit when in-tree), plus the `--from`
    path when set (discuss Reads the file itself — never inline its content into the invocation). A
    `--from` file that does not parse as a recognized feature-spec is still imported, but as plain
    prose input to discuss, stated as such — no structured `IMPORT.md` mapping. discuss is
    interactive; its questions surface normally here (the same posture as spec below), and its own
    autonomous degrade covers headless runs — drive passes no `auto` token to this dispatch (2b's
    spec-completeness dispatch below does).
    Uncertainty-gating stays **inside** discuss (triage decides; all-Clear writes nothing): drive
    adds no second gate on the way in, only the artifact gate on the way out. **Gate:** if
    `<FR>/specs/<slug>/INTENT.md` exists, `node "${CLAUDE_PLUGIN_ROOT}/scripts/intent-lint.mjs"
    <FR>/specs/<slug>/INTENT.md` must exit 0 — otherwise **stop** and surface the printed violations.
    INTENT absent is the valid all-Clear skip, not a failure.

    **Bug-lane stop.** A bug report is an ordinary feature whose INTENT happens to carry an
    `## Assessment` block (`skills/discuss/references/INTENT.md`) — no new step, no reordering. When
    `<FR>/specs/<slug>/INTENT.md` carries that section, check it section-scoped, the same pattern as 0b's
    owed check below: `node "${CLAUDE_PLUGIN_ROOT}/scripts/section-match.mjs" section-matches
    <FR>/specs/<slug>/INTENT.md Assessment assessment-invalid-or-low` — exit 0 = hit.
    A hit → **stop and report**, here, **before the marker drop below** — zero fix commits, and on a
    non-`--from` run zero branch too, since step 1 has not run yet. On a `--from` run the branch
    already exists by design (carrying discuss's import snapshot commit, if it wrote one) — the
    disclosed stray-branch consequence in **Import runs** above. **Unconditional in both modes:**
    `route:` is *recorded only* — even `route: inline` still executes this pipeline path this slice,
    drive is never wired to branch on it — so with one-way routing there is no route to be
    conservative about, and no
    interactive override for a `low`-confidence stop: re-invoke discuss with more information instead.
    Autonomous surfaces the stop via the **Stop report** below, naming the stage (`discuss`) and the
    Assessment reason (the `verdict`/`confidence` value that tripped it). **Do not drop
    `discuss.done` on this path** — the marker asserts "requirement evaluated", and a re-drive must
    re-enter 0a and re-assess rather than resume past it straight into research with the block never
    re-checked (the **Resume entry** rule above skips a stage solely on its marker's presence). Any
    other Assessment (`valid`/`likely-valid-needs-repro` at `med`/`high` confidence) is a no-op here:
    fall through to the marker drop and drive's normal sequence, unchanged.

    **On pass, drop the marker:** when `<FR>/specs/<slug>/INTENT.md` exists, stamp it with the artifact hash
    — `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --artifact <FR>/specs/<slug>/INTENT.md --once
    .devloop/state/<slug>/discuss.done`; INTENT
    absent (the legitimate all-Clear) keeps today's timestamp-only write — `node
    "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --stamp --once
    .devloop/state/<slug>/discuss.done` (either arm: nonzero → warn, don't stop). *(Skipped entirely when resuming
    past discuss; the global re-gate below re-runs this gate on a re-entry.)*

0b. **research** — gate **owed-then-satisfied**: ask whether research is *owed* before whether it is
    *satisfied* — `stage=research` alone cannot distinguish "no research needed" from "research
    missing", so a lint-only gate would wedge on the no-questions case.
    - **Owed?** Research is owed only when `<FR>/specs/<slug>/INTENT.md` exists **and** its
      `## Questions` section holds a `route=research` entry — checked section-scoped:
      `node "${CLAUDE_PLUGIN_ROOT}/scripts/section-match.mjs" section-matches
      <FR>/specs/<slug>/INTENT.md Questions questions-route-research` — exit 0 = a hit (section-scoping
      is load-bearing: `## Answers` entries share the exact `- **Q<N>**` line prefix, so a
      whole-file check would false-trigger on an Answer whose prose cites `route=research` and send
      drive into research with zero coverable questions). No hit, or no INTENT.md → research is
      **not owed**: skip the stage and **drop the marker** — `node
      "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --stamp --once
      .devloop/state/<slug>/research.done` (nonzero →
      warn; the marker records "requirement evaluated", not "artifact produced").
    - **Owed:** run `node "${CLAUDE_PLUGIN_ROOT}/scripts/intent-lint.mjs" <FR>/specs/<slug>/INTENT.md
      stage=research`. Exit 0 (a resume where RESEARCH.md already covers the ledger) → skip the
      invocation and drop the marker. Exit 1 → invoke the `research` skill (Skill tool) with the
      feature name and `feature-root=<FR abs path>` (omit when in-tree), then re-run that same command as the **gate**: exit 0 → drop the marker; still
      1 → **stop** and surface the violations (a researcher that cannot cover the ledger is a BLOCK
      — the skill's own re-dispatch-once rule already ran inside the invocation). *(Skipped entirely
      when resuming past research; the global re-gate below re-runs this gate on a re-entry.)*

1. **Feature root** (must precede any implement commit; on a `--from` run it has already run
   before 0a — **Import runs** above — and re-reaching it here is an idempotent no-op). Move off the
   base branch/tree so implement's commits don't land there (else ship later refuses and the run
   yields no PR). A base commit is guaranteed by the precondition above. **Consult the toggle
   first:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs" --behavior worktree`.
   - **Literal `off` AND FR resolved in-tree above** (no worktree already registered for this slug)
     — today's branch-only path, unchanged: resolve the default branch the way ship does:
     `git symbolic-ref --short refs/remotes/origin/HEAD` (strip `origin/`), falling back to
     `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`. Then:
     - **default resolved & current branch == default:** move — `node
       "${CLAUDE_PLUGIN_ROOT}/scripts/branch-start.mjs" <slug>` (the reuse path — a `<slug>` branch left
       by a prior run — is drive's one idempotency concession, not resume; the create path alone
       records the branch point to
       `.devloop/state/<slug>.base` — the **branch-point ref**, consumed by tdd-gate/doctor/heal-guard to
       scope their commit-range scans to this feature. Recording fires only on the create path, never on
       a plain reuse (switching to an existing `<slug>` branch) or the next bullet's "use it
       as-is" (a pre-created branch): capturing HEAD mid-feature would mis-bound the range worse than no
       bound at all — fail-open beats fail-wrong, so an already-existing branch simply leaves `.base`
       absent).
     - **default resolved & already on a non-default branch:** use it as-is (respect a pre-created
       feature branch) — no `.base` write; the branch already existed.
     - **default unresolvable but the repo has commits** (a **local-only repo with no remote yet** —
       no `origin/HEAD`, `gh` null): *not* un-bootstrapped. The base can't be read from a remote, so
       land on the feature branch by convention: `node
       "${CLAUDE_PLUGIN_ROOT}/scripts/branch-start.mjs" <slug>` —
       the same create-path-only `.base` recording as the first bullet. ship (which needs a remote) is
       the human's next step — a local repo is a valid place to drive spec→verify.
   - **Otherwise** (toggle on, or `off` with a worktree already registered for this slug — existing
     state wins resolution over the toggle) — `node
     "${CLAUDE_PLUGIN_ROOT}/scripts/worktree-start.mjs" <slug>`, then branch on its output:
     - **an absolute path** → that is FR for the rest of the run (it migrated any main-root
       `specs/<slug>/` into it and recorded `.base` on its create arm — do not duplicate either).
     - **`in-tree`** → the degrade arm — the `<slug>` branch is already checked out in the main tree
       (an in-flight pre-slice feature): disclose "worktree isolation unavailable — branch already
       checked out here" and run the branch-only path above (the `off` arm's bullets), unchanged. FR
       stays in-tree for the rest of the run — same runtime shape as `worktree: off`, except the
       pre-resume doctor above already graded this run on FR-resolved-in-tree (no registered
       worktree existed to grade), since it cannot know in advance that this arm would degrade.
     - **nonzero exit** → **STOP**, surfacing its stderr verbatim (the `<slug>` branch is checked out
       in some *other* worktree — never degrade into a blind `branch-start` that would clobber `.base`
       on its way to the same failure).

2. **spec** — invoke the `spec` skill (Skill tool) with the feature name and `feature-root=<FR abs
   path>` (omit when in-tree). spec is interactive; its
   questions surface normally here. **Gate:** confirm `<FR>/specs/<slug>/SPEC.md` exists (Glob). If not,
   stop and report — spec did not produce a contract. Then, when `<FR>/specs/<slug>/INTENT.md` exists,
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/intent-lint.mjs" <FR>/specs/<slug>/INTENT.md stage=spec` must exit
   0 — otherwise **stop** and surface the printed violations (the terminal Q-join, checked
   mechanically at the seam — the same artifact-gate posture as 0a/0b; spec's own self-check is the
   stage's inner loop, this is drive's gate, and it is what confirms a re-gated revision actually
   carried the discovery). INTENT absent → nothing to join, skip the lint. **On pass, drop the marker,
   stamped:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --artifact <FR>/specs/<slug>/SPEC.md
   --once
   .devloop/state/<slug>/spec.done` (nonzero exit → warn, don't stop — a lost marker only re-runs spec
   next resume). *(Skipped entirely when resuming past spec.)*

2a. **Import safety gate** (fires whenever an imported or seeded IMPORT.md exists). Like step 1 this
    is a **property, not a position** — a gate on the mapping's *current state*, not a stage with a
    marker: it fires on the way out of step 2 **and** on any run whose resume entry is **plan or
    later**. `spec.done` drops at step 2's gate, *before* this one, so a positional reading would let
    every resume past spec (the re-invocation that follows a stop below among them) skip the gate
    entirely. When
    `<FR>/specs/<slug>/IMPORT.md` exists, it MUST carry a `## AC mapping` section (spec writes
    one for every IMPORT.md-bearing feature) — check presence explicitly with
    `node "${CLAUDE_PLUGIN_ROOT}/scripts/section-match.mjs" heading-present <FR>/specs/<slug>/IMPORT.md
    "AC mapping"`; if **absent** (nonzero), coverage was never
    recorded — an anomaly, **or** spec has not yet run over a fresh import (a standalone
    `discuss --from` onto an already-past-spec slug leaves the downstream markers intact, so entry
    computes past spec): **stop** rather than proceed (a silent proceed is the
    one outcome this gate forbids), naming both readings — the second is repaired by
    `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/<slug>/spec.done` and a
    re-drive, which re-authors the mapping from the new source.
    **Present:** then **both section counts must be exactly one** —
    `node "${CLAUDE_PLUGIN_ROOT}/scripts/section-match.mjs" heading-count-1 <FR>/specs/<slug>/IMPORT.md
    "AC mapping"` and the same for `Source`.
    Not exactly one → **stop**: *section count violates the exactly-one invariant — duplicate, or
    absent for `## Source`; the extracted mapping may be stale*. Both writers replace their section in
    place, so a second copy means the section extraction below reads the **first** one and can
    silent-pass a
    divergence recorded in the second; a zero `## Source` count is caught **only** by this check (no
    other check here guards it), which is why one stop covers both readings. The counts scan raw
    lines, so a *fenced* snapshot line reading literally `## Source` or `## AC mapping` inflates the
    count into a false STOP — the gate's accepted direction, and the stop names the count, so the
    repair is self-evident. Then confirm the mapping actually holds rows, with the same
    section as the state check below — `node "${CLAUDE_PLUGIN_ROOT}/scripts/section-match.mjs"
    section-has-rows <FR>/specs/<slug>/IMPORT.md "AC mapping"`. **Zero rows** (nonzero) is a heading an
    interrupted spec write left
    empty, which the presence and state checks both pass: the same "spec did not record coverage" state
    as an absent heading → **stop**, same fail-closed rationale.
    **With rows:** check the section section-scoped — the same
    named check as 0a's bug-lane stop, tolerant of leading whitespace, so a false STOP
    from a loose match beats a silent proceed: `node "${CLAUDE_PLUGIN_ROOT}/scripts/section-match.mjs"
    section-matches
    <FR>/specs/<slug>/IMPORT.md "AC mapping" import-narrowed-or-out-of-repo`. A hit (a source AC
    mapped `narrowed` or `out-of-repo`, never fully `covered`) → the divergence must reach a human
    before the pipeline proceeds — **unless it already has**:
    - **Already acknowledged?** `.devloop/state/<slug>.import-ack` holds the `git hash-object` of the
      `IMPORT.md` whose divergence a human accepted. Marker present **and** its content equal to the
      file's current hash — `node "${CLAUDE_PLUGIN_ROOT}/scripts/hash-match.mjs" bare
      .devloop/state/<slug>.import-ack <FR>/specs/<slug>/IMPORT.md` — exit 0 → disclose one line ("import
      divergence previously acknowledged —
      proceeding") and fall through to plan. The hash covers the **whole file, not the mapping
      section**: a revised source can change what a source AC *says* while re-narrowing to
      byte-identical mapping rows, and a section-scoped hash would fail open on exactly that.
    - Classify the arm by tool availability — the same rule as init's hybrid-by-mode and discuss's
      autonomous degrade: **AskUserQuestion available → interactive; unavailable → autonomous.**
      Never substitute a prose question for either arm.
    - **Interactive, not acknowledged** → **AskUserQuestion**: accept the recorded divergence, or stop
      to revise. **Accept** → write the ack (`node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs"
      --hash <FR>/specs/<slug>/IMPORT.md .devloop/state/<slug>.import-ack`) and fall through to plan.
      **Stop to
      revise** → stop via the **Stop report** below.
    - **Autonomous, not acknowledged** → **stop** via the **Stop report** rather than assuming the
      narrowing is acceptable, naming the ack command verbatim as the way to accept it and re-run:
      `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --hash <FR>/specs/<slug>/IMPORT.md
      .devloop/state/<slug>.import-ack`.

    On any stop here, do not proceed to plan. The ack is **self-invalidating**: a re-spec that changes
    the mapping, or any re-import (it overwrites `## Source`), changes the file hash and the gate stops
    again; a change leaving the file byte-identical leaves the ack standing, which is correct — the
    accepted divergence is unchanged. It therefore appears in no re-gate/re-import clear list and needs
    no fresh-run reset (its lifecycle below); ship's archive sweep retires it per cycle.
    IMPORT.md absent (no imported/seeded IMPORT.md for this slug) — or present with a `## AC mapping` that
    is entirely `covered` — is a no-op: fall through to plan, unchanged.

2b. **Spec-completeness review** (advisory, `target=spec` — the reviewer's fresh-context hunt for
    the AC a SPEC should have but doesn't, pre-plan; never gates, `agents/reviewer.md`'s spec arm).
    2b carries **no `.done` marker and no resume entry**: it plays no part in the entry computation
    above (`entry = the first of [discuss, research, spec, plan, implement] whose marker is
    absent`) — a run whose resume entry computes to `plan` or later skips 2b outright, unlike step
    2a's property-not-a-position gate, which re-fires on every such resume.

    **Bug-lane skip, checked first:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/section-match.mjs"
    heading-present <FR>/specs/<slug>/INTENT.md Assessment`
    — exit 0 means this is a bug report (any nonzero — no `## Assessment` section, or INTENT.md
    absent, the legitimate all-Clear — means it isn't) → skip 2b entirely, fall through to step 3.
    A bug SPEC is a deliberate single `AC-1`;
    completeness noise here would fight the bug lane's own Replace semantics. The check lives here,
    not in the review skill (2b is drive's own gate on whether to invoke review at all, not a check
    review makes internally) — a standalone `review <bug-slug> target=spec auto` bypassing it is
    harmless, since the bug lane already routes sweep output to `## Out of scope`.

    **Otherwise:** classify the arm the same way as 2a's ack path and discuss's degrade —
    AskUserQuestion available → attended; unavailable → autonomous.
    - **Attended:** invoke the `review` skill (Skill tool) with the feature name, `feature-root=<FR
      abs path>` (omit when in-tree), and
      `target=spec`. Surface the findings via **AskUserQuestion** — adopt-all / pick / none,
      recommendation-first. **Any adoption** (adopt-all or a pick): `node
      "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs"
      .devloop/state/<slug>/spec.done` → re-invoke the `spec` skill (Skill tool) with the feature
      name, `feature-root=<FR abs path>` (omit when in-tree), and the adopted findings (spec's add-only rule takes over — each lands as a new `AC-N`,
      never a Replace) → re-run the step-2 gate's lint, `node
      "${CLAUDE_PLUGIN_ROOT}/scripts/intent-lint.mjs" <FR>/specs/<slug>/INTENT.md stage=spec` (when
      INTENT.md exists) → re-evaluate step 2a in full (a pure add leaves `## AC mapping`
      byte-identical and any ack stands; an amend correctly re-stops 2a) → do **not** re-run 2b this
      pass (one adopt-and-revise round per drive of this feature) → re-drop the marker, stamped
      (`node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --artifact <FR>/specs/<slug>/SPEC.md --once
      .devloop/state/<slug>/spec.done`) → proceed to step 3. **None adopted** → proceed to
      step 3 unchanged. A crash mid-round resumes at spec (its marker was just removed) and
      re-surfaces 2b on the next drive — fine: an adopted-as-AC finding is suppressed by the
      reviewer's own AC-first noise rule, so nothing doubles up.
    - **Autonomous:** invoke the `review` skill (Skill tool) with the feature name, `feature-root=<FR
      abs path>` (omit when in-tree), and
      `target=spec auto` — never stop; the reviewer's own autonomous arm writes findings as
      negative ASSUMPTIONS entries (`agents/reviewer.md`), not drive. Proceed to plan.

3. **plan** — invoke the `plan` skill (Skill tool) with the feature name and `feature-root=<FR abs
   path>` (omit when in-tree). **REGATE first (return
   site 1 of 6):** if the invocation surfaces a `REGATE spec-invalidating: …` line instead of a plan
   (a first planner run can find the SPEC wrong before writing anything), route to the **global
   re-gate** (below) *before* the existence gate — otherwise the missing PLAN.md would reach
   plan-verify as a confusing anomaly. (The planner never emits `plan-only` — a plan-tier problem
   folds into the plan it owns.) **Gate:** confirm `<FR>/specs/<slug>/PLAN.md` exists. The planner's own
   coverage-gap self-report is an early-exit hint; the **mechanical** gate is step 4 sub-step 1's plan
   gate (T-id lint, then plan-verify).

4. **plan→implement seam** (the wiring this stage adds) — a **convergence-terminated re-plan loop**
   wrapping the mechanical plan-verify gate and the advisory plan-review. Track `prev_count = -1` as loop
   state. Each iteration:
   1. **plan gate** — the mechanical T-id continuity lint runs first (cheap, deterministic), then the
      existing plan-verify coverage check runs unchanged. **Unconditional** — unlike the other
      INTENT-guarded call sites (0a/0b/2), a no-INTENT (all-Clear) feature still runs both the lint
      and the snapshot copy below: `stage=plan` runs its PLAN/SPEC-only checks (coverage,
      dangling-`covers=`, T-id continuity incl. snap-diff) with the `## Decisions` D-join skipped
      silently — there is no INTENT to hold one (`scripts/intent-lint.mjs`).
      - **Gate:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/intent-lint.mjs" <FR>/specs/<slug>/INTENT.md
        stage=plan snap=.devloop/state/<slug>.plan.snap` (the explicit `snap=` path — never derived
        from the FR-seated INTENT path — is what keeps the snap-diff checks live once FR ≠ main root;
        the snap itself is always main-root, matching the write site just below).
        - exit 0 → `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --from <FR>/specs/<slug>/PLAN.md
          .devloop/state/<slug>.plan.snap` (the ONE write site for the snap — the last lint-passed
          plan) → continue to plan-verify below.
        - exit 1 → **bounded repair loop:** surface the violation lines, then re-invoke the `plan`
          skill with the feature name, `feature-root=<FR abs path>` (omit when in-tree), a **`replan`** token
          plus the violation lines as the invocation discovery (the
          same forwarding channel the plan-only route below reuses) and re-run this gate. **Bound:
          one repair re-dispatch per step-4 iteration** — a second consecutive exit 1 → **stop** and
          surface the violations (fail-closed, never loop on the unrepaired file). **REGATE arm (this
          is return site 6 — it sits textually before site 2 below):** if the repair re-plan surfaces
          `REGATE spec-invalidating: …` instead of a revised plan, route to the **global re-gate**
          (below) exactly as return site 2 does — never re-run the gate on the unchanged file, never
          bury the discovery under a lint report.
      - **plan-verify** — `verify` skill with `stage=plan`, `feature-root=<FR abs path>` (omit when
        in-tree), the mechanical coverage check. **This
        gates:** an orphan-requirement / coverage BLOCK stops the run **before implement** — surface
        the BLOCK rows and stop. Do **not** drop `plan.done` here (see the terminal below): a
        per-iteration drop on PASS would let a *later* re-plan's coverage BLOCK be skipped on resume.
   2. **plan-review** — `review` skill with `target=plan`, `feature-root=<FR abs path>` (omit when
      in-tree), advisory. The reviewer writes
      `<FR>/specs/<slug>/REVIEW.md` and returns findings; **surface** the one-line findings (never a blocker).
   3. **Decide** — `node "${CLAUDE_PLUGIN_ROOT}/scripts/replan-decision.mjs" <FR>/specs/<slug>/REVIEW.md
      <prev_count>` prints one line (it re-plans only while the finding count *strictly shrinks*, which
      bounds the loop structurally — no fixed cap):
      - `replan <count>` → set `prev_count = <count>`, invoke the `plan` skill with the feature name,
        `feature-root=<FR abs path>` (omit when in-tree), and a **`replan`** token
        (the planner reads REVIEW.md and revises PLAN.md to resolve the findings). **REGATE (return
        site 2 of 6):** if the re-plan surfaces `REGATE spec-invalidating: …` instead of a revised
        plan, route **out of the loop** to the **global re-gate** (below) — do *not* loop back to
        plan-verify, which would re-verify the unchanged stale PLAN, PASS, and silently drop the
        discovery. Otherwise **loop back to sub-step 1** — the new plan is re-verified, so a
        re-plan-introduced BLOCK is caught next iteration.
      - `continue 0 no-review` → REVIEW.md is **absent, or present but not `target=plan`** (an
        explicit non-plan header reads identically to absence — count is always 0 for both). Warn
        `review produced no usable REVIEW.md; continuing` and fall through to the terminal —
        advisory, never blocks.
      - `continue <count> clean|no-progress` → fall through to the terminal (findings converged, or the
        set stopped shrinking; either way review is advisory, so **continue to implement**, never stop —
        the deliberate inverse of the self-heal loop's fail-closed exhaustion in step 6a).
   **Loop terminal (any `continue`).** A `continue` is only reachable *after* this iteration's plan-verify
   PASS (a BLOCK stops the loop above), so the plan stage has cleared its gate. **Drop the marker now,
   stamped:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --artifact <FR>/specs/<slug>/PLAN.md
   --once
   .devloop/state/<slug>/plan.done` (nonzero → warn). The marker means *plan stage cleared
   incl. its gate*; dropping it only here
   (never on a per-iteration PASS) keeps a resume from skipping into implement over a re-plan's live BLOCK.
   Any findings still present are advisory (surfaced + in REVIEW.md) — they never block the seam.

5. **implement** — invoke the `implement` skill (Skill tool) with the feature name and `feature-root=<FR
   abs path>` (omit when in-tree). **REGATE
   (return site 3 of 6):** if the invocation surfaces a `REGATE <spec-invalidating|plan-only>: …`
   line, route **immediately** on the tier word — never fall through to verify first, which would only
   self-rescue via step 6a after a wasted verify cycle. `spec-invalidating` → the **global re-gate**
   (below); `plan-only` → the **plan-only route** (below), **at most once per contract version**,
   gated on the one-shot `.devloop/state/<slug>.plan-replan`:
   - **absent** → record it (`node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --stamp
     .devloop/state/<slug>.plan-replan`, nonzero → warn,
     don't stop) and take the route.
   - **present** → the same plan-tier discovery is cycling past an already-spent re-plan → **stop and
     surface** the REGATE line verbatim via the **Stop report** below (the escalation shape heal
     exhaustion uses; a byte-compare bound would miss plan oscillation — each re-plan differs, same
     REGATE
     forever). Next command in the report: fix the plan-tier issue, or `node
     "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs"
     .devloop/state/<slug>.plan-replan` to grant one more.

   This gate lives **here, in return site 3's arm only**. **Heal escalation**'s entry to the same
   plan-only route below carries its own contractually-granted re-plan, gated on
   `.devloop/state/<slug>.heal-replan` alone, and must never be blocked by a spent `plan-replan`.

   Otherwise (no REGATE line), if the implementer
   reports a task it could **not** drive to GREEN (or a test command that errors), **early-exit**
   here — but the true gate is the next step: a false "success" still fails verify(impl).

6. **verify (impl)** — invoke the `verify` skill with `stage=impl` (the default) and `feature-root=<FR
   abs path>` (omit when in-tree). **This is the
   artifact gate for the implement seam**, not the implementer's word — it reasoning-blindly grades
   real test output + git. Read `<FR>/specs/<slug>/VERIFY.md`: `## Verdict` **PASS** → the seam clears; **drop
   the marker** `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --stamp --once
   .devloop/state/<slug>/implement.done` (nonzero → warn), then go to step 7. The marker lands on verify
   PASS, not on the implementer returning — implement isn't "done" until GREEN.
   **On FAIL or any BLOCK**, branch on how this run reached step 6:
   - **Resumed with `implement.done` already present** (entered here without running implement this
     invocation): this is a **regression** — the marker asserts the feature *was* GREEN, so a FAIL is a
     broken premise, not a fresh failure. **STOP** (fail-closed): `previously-completed feature now fails
     verify — state changed under resume; inspect, or delete .devloop/state/<slug>/implement.done to
     re-heal`. Do
     **not** silently re-enter the heal loop (auto-healing would misreport a lost-commits regression as a
     re-plan coverage gap).
   - **Otherwise** (implement ran this invocation, `implement.done` absent) → enter the **self-heal
     loop** (6a). Implement is not yet done, so a FAIL is a fresh failure to heal.

6a. **Self-heal loop** (replaces the Phase-1 report-and-stop). **Consult the toggle first, before
    anything else here:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs" --behavior heal` —
    literal `off` → skip this loop entirely (sub-step 1's guard-arm never runs, so
    `.devloop/state/heal-active` is never written) and report the FAIL via the **Stop report**
    below, the same terminal shape as cap-3 exhaustion with no escalation route. Anything else →
    the loop as written below, unchanged. Compute the **failing set** = the
    VERIFY.md `## Trace matrix` rows whose `result` is **not** `PASS`/`MANUAL`, plus any BLOCK rows
    under `## Unmapped`. Then loop, **cap 3 attempts** (a kill-switch denial on any call below stops
    the loop immediately per the global rule above — never disarm the guard first):
    1. **Arm the guard** — `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --stamp
       .devloop/state/heal-active` (rewrite it fresh each
       attempt; its mtime is the guard's liveness signal). While it exists the `heal-guard` hook
       freezes the SPEC + this feature's tests, so the re-implement can change **only code** — it
       cannot reward-hack the reasoning-blind verifier by weakening a test.
    2. **Re-implement in heal-mode** — invoke the `implement` skill with `feature-root=<FR abs path>`
       (omit when in-tree) and a **`heal`** token. The
       implementer reads VERIFY.md's failing rows, fixes the code, and commits each fix as
       `feat(<scope>)`. **If it returns stop-and-surface (return site 4 of 6)** — a heal-mode BLOCK
       carries a `REGATE` line naming its tier: `plan-only` (e.g. a failing AC with **no committed
       test** — a coverage/plan gap it must not paper over) or `spec-invalidating` (the only
       possible fix is a test/SPEC change) — first disarm the guard (`node
       "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/heal-active`,
       sub-step 3's every-exit rule), then route on the tier word: `plan-only` → the **heal
       escalation** (below — one automatic re-plan, at most once per contract version);
       `spec-invalidating` →
       the **global re-gate** (below). Do not re-verify first. A stop-and-surface return carrying
       **no** REGATE line (e.g. a fix that cannot reach GREEN) → disarm the guard and **stop** via the
       **Stop report** (below), reporting it verbatim — distinct from a no-progress abort, and not
       escalated: the implementer gave up without a tier, so there is nothing to auto-route.
    3. **Disarm the guard** — `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs"
       .devloop/state/heal-active`, on **every** path out of the attempt
       (normal and error), so a later standalone `implement` never inherits a stale freeze.
    4. **Re-verify** — invoke `verify stage=impl` again, with `feature-root=<FR abs path>` (omit when
       in-tree); recompute the failing set from the new
       VERIFY.md. `## Verdict` **PASS** → healed; **drop `implement.done`** (same command as step 6),
       then go to step 7. New failing set **not a strict subset**
       of the previous (it didn't shrink) → **no-progress abort**: a **notified stop** (the **Stop
       report** below) with the still-failing rows — a stagnant or growing set is the fail-closed
       signal, deliberately *not* escalated (escalation is the cap's job; a mixed set with one
       un-healable AC surfaces the whole set here). Otherwise loop, up to the cap.
    **Exhausted** (3 attempts, still failing) → the loop gave up in-place → **heal escalation**
    (below): classify the residual failure and route it once. Always leave `.devloop/state/heal-active`
    cleared when the loop ends.

**Heal escalation** (the self-heal loop gave up in-place — reached from 6a's cap-3 **Exhausted**
terminal, and the routing target for return site 4's `plan-only`). The steal from superpowers' "3+
failed fixes → question the architecture": **one automatic re-plan, then stop**. `.devloop/state/heal-active`
is already cleared (6a sub-step 3) before you arrive here; the classify-only pass below re-arms and
disarms it around its own invocation, and nothing else here arms it.
1. **Get the tier** — drive routes by the tier word only; the *implementer* classifies (same division
   of labor as return site 4):
   - **From return site 4** the tier is already in hand (its `REGATE <tier>:` line) — use it, skip to 2.
   - **From cap-3 Exhausted** no REGATE was surfaced (a proactive one would have routed via return site
     4 before the cap). **Arm the guard for the pass** — `node
     "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --stamp .devloop/state/heal-active`
     (the pass writes nothing by contract, so the freeze costs it nothing and makes the promise
     hook-enforced rather than prose) — then invoke the `implement` skill with `feature-root=<FR abs
     path>` (omit when in-tree), the **`heal`** token,
     and an explicit *classify-only* instruction: heal is exhausted after 3 attempts, the failing rows
     are `<the failing set>`, **do not attempt further fixes or commits** — return the single `REGATE
     <plan-only|spec-invalidating>: <discovery + evidence> — <what it invalidates>` line the driver
     will route on (its Heal-mode / Edge-cases contract already defines exactly these two lines).
     **Disarm on every path out of the pass** — `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs"
     .devloop/state/heal-active`, normal or error, the
     same every-exit rule as 6a sub-step 3, so a later standalone `implement` never inherits a stale
     freeze (a kill-switch denial overrides this too, per the global rule — stop, never disarm first). A return carrying **no parseable `REGATE <tier>` line** (the same shape return site 4
     handles explicitly) → disarm, then **stop** via the **Stop report** below with the exhausted
     failing rows: the classifier gave up without a tier, so there is nothing to route on and drive
     never guesses one.
2. **Route by the tier word** (quote the REGATE line **verbatim** in every report — drive splits on
   nothing inside it):
   - **`spec-invalidating`** → the **global re-gate** (below). The contract itself is in doubt; the
     global re-gate's ledger no-progress abort (and the front door's own headless degrade) bound
     it — the "wider radius stops immediately" path needs no heal-specific counter, so this rider adds
     none there.
   - **`plan-only`** → **one automatic re-plan, at most once per contract version**, gated on
     `.devloop/state/<slug>.heal-replan` **alone** (never on `.devloop/state/<slug>.plan-replan` — return site 3's
     one-shot; this entry to the plan-only route deliberately bypasses it). **Consult the toggle
     first:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs" --behavior heal-replan` — literal
     `off` → skip the automatic re-plan unconditionally and **stop, actively** (the **Stop report**
     below) regardless of the marker's state — exhaustion stops here, no re-plan. Anything else →
     the marker-gated behavior below, unchanged:
     - **absent** → the *first* heal-escalation re-plan. Record it, then re-plan **silently** (no chat
       notification — the auto re-gate's durable trace is the revised `PLAN.md` the plan-only route
       writes, plus this marker; a chat line would bury under the run's output): `node
       "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --stamp
       .devloop/state/<slug>.heal-replan` (nonzero → warn, don't stop), then take the **plan-only route**
       (below) with the REGATE line's discovery text.
       <!-- ponytail: one-shot, hardcoded 1 — deterministic, worst case two implement+verify+heal
            cycles. Heal cycles are expensive with no clean strict-progress metric, so decision 4 chose
            this over a counted N-shot or the ledger no-progress bound. Upgrade to a counter written
            under the same marker if two cycles ever proves too few. -->
     - **present** → the *second* heal escalation, after the auto re-plan already ran → **always stop,
       actively** (the **Stop report** below): one auto re-plan didn't clear it, so a human decides.
       Do **not** re-plan again. Durable record: the marker (present) + `<FR>/specs/<slug>/VERIFY.md`'s
       failing rows. Next command in the report: fix the underlying issue then re-run
       `/devloop:drive <feature>` — or `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs"
       .devloop/state/<slug>.heal-replan` to grant one more auto re-plan.

**Marker lifecycle — `.devloop/state/<slug>.base`.** Same machine-state posture as the one-shots
below. Written only on the branch-*create* fallback in step 1 (never on branch reuse — a mid-feature
HEAD would mis-bound the range; fail-open beats fail-wrong). **Kept** across the global re-gate and a
`--from` re-import (the branch doesn't change); **dropped** by the fresh-run reset above and ship's
archive sweep (both modes) — the next cycle's branch creation records a fresh one. Consumers
(tdd-gate, doctor's `rewrittenTddHistory`, heal-guard) treat absent/invalid content as
no-bound-fall-open.

**Marker lifecycle — the two re-plan one-shots.** Both are machine state (`.devloop/state/` is
gitignored-equivalent, and doctor treats it as machine-noise, so neither needs a doctor or gitignore
change).

`.devloop/state/<slug>.heal-replan` — existence = "the one heal-escalation auto re-plan for this contract
version has been consumed."
- **Written** — in the `plan-only`/absent branch above.
- **Survives a resume** — never cleared while any `.devloop/state/<slug>/*.done` marker other than `ship.done`
  is present.
- **Reset** — on a genuine **global re-gate** (its own sub-step 1 below clears it — a changed contract earns a
  fresh heal budget), on a **re-import** (the Re-import re-entry above clears it, same reason), and at
  the top of a **fresh run** (the Fresh-run reset above — which a revision cycle over a shipped slug
  reaches, `ship.done` alone being carved out of that condition).

`.devloop/state/<slug>.plan-replan` — existence = "the one plan-only re-plan return site 3 grants for this
contract version has been consumed." Identical lifecycle: written in return site 3's `plan-only`/absent
arm (never by **Heal escalation**), survives a resume, reset by the global re-gate, the re-import
re-entry, and the fresh-run reset.

**Marker lifecycle — `.devloop/state/<slug>.plan.snap`.** Same machine-state posture, but its content is
the last PLAN.md that passed the stage=plan lint, not a timestamp: written by the plan gate's
`atomic-write.mjs --from` on PASS (step 4 sub-step 1 above, the ONE write site), read only by the
lint's snap-diff checks.
**Kept**, not cleared, by the global re-gate, drive's re-import re-entry, and discuss's own re-import
clear — continuity across a contract revision is wanted (implement may have committed against those
ids). **Dropped** only by the fresh-run reset above, ship's archive sweep (both modes), and the
inconsistent-resume recovery when PLAN.md itself is the missing artifact — the one-sentence rule:
every re-gate/re-import list **keeps** the snap; only the fresh-run reset, ship's sweep, and that
recovery path **drop** it.

**Marker lifecycle — `.devloop/state/<slug>.import-ack`.** Same machine-state posture, but its content is a
`git hash-object` of `<FR>/specs/<slug>/IMPORT.md`, not a timestamp — so it self-invalidates instead of
being cleared: written by step 2a's acknowledgment path, read only there, absent from **every** clear
list and from the fresh-run reset (an unchanged IMPORT.md means an unchanged accepted divergence).
It is retired per revision cycle by ship's archive sweep.

Markers only, never artifacts.

**Plan-only route** (from return sites 3 and 4 — the implementer's `REGATE plan-only`; the planner
never emits it). The SPEC holds; the PLAN is invalidated. Quote the REGATE line **verbatim** when
reporting — drive reads only its tier word and treats the rest as prose (nothing splits on the
interior ` — `):
1. **Invalidate the plan-stage markers:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs"
   .devloop/state/<slug>/plan.done .devloop/state/<slug>/implement.done`
   (`implement.done` is normally absent — it drops only on verify PASS — but a non-monotonic resume
   set can leave a stale one; markers only, never artifacts).
2. **Re-plan:** invoke the `plan` skill with `feature-root=<FR abs path>` (omit when in-tree), the
   **`replan`** token, **plus the REGATE line's
   discovery text** (the planner's dual-source re-plan: REVIEW.md and/or the invocation discovery,
   fail-closed on neither). **REGATE (return site 5 of 6):** this re-plan can itself discover the SPEC
   is wrong and surface `REGATE spec-invalidating: …` instead of a revised plan → route to the
   **global re-gate** (below), exactly as return site 2 does. Do **not** fall through to sub-step 3,
   which would re-enter the step-4 seam against the stale PLAN and PASS on it.
3. **Re-enter the step-4 seam loop** afresh (`prev_count = -1`) and continue forward from there —
   `plan.done` re-drops at that loop's terminal as normal.

**Global re-gate** (from return sites 1–6 — any `REGATE spec-invalidating`). The contract itself is
in doubt; fold the discovery back through the front door. Quote the REGATE line **verbatim** in every
report (same prose rule as above):
1. **Invalidate the stale markers:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs"
   .devloop/state/<slug>/spec.done
   .devloop/state/<slug>/plan.done .devloop/state/<slug>/implement.done
   .devloop/state/<slug>.heal-replan .devloop/state/<slug>.plan-replan` — markers
   only, never artifacts (doctor's own fix idiom; SPEC.md and PLAN.md stay on disk for the revision
   path). The two trailing `.devloop/state/` one-shots reset the heal-escalation and plan-only re-plan
   budgets: a changed contract earns fresh budgets. `discuss.done`/`research.done` **stay**: the front
   door was evaluated, and the re-entry below re-evaluates it anyway.
2. **Snapshot the ledger** for the progress check: if `<FR>/specs/<slug>/INTENT.md` exists (check with
   Glob/Read), `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --from <FR>/specs/<slug>/INTENT.md
   .devloop/state/<slug>.intent.snap`; if `<FR>/specs/<slug>/ASSUMPTIONS.md` exists, `node
   "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --from <FR>/specs/<slug>/ASSUMPTIONS.md
   .devloop/state/<slug>.assumptions.snap` — each call only if its source exists. Slug-scoped names,
   so two slugs re-gating
   never collide and an interrupted run leaves no unowned `.devloop/state/` file.
3. **Re-enter discuss** — invoke the `discuss` skill (Skill tool) with the feature name, `feature-root=<FR
   abs path>` (omit when in-tree), **and the
   REGATE line's discovery text** (discuss records it as triage evidence — its blocklist carve-out).
   Then re-run the **full step-0a gate** — the lint **and** the `## Assessment` bug-lane stop, since a
   re-invoked discuss can rewrite the verdict to `invalid`/low confidence and forward is then a
   non-bug (stop-and-surface exactly as 0a does) — and the **step-0b research gate**. **Stamp
   refresh:** once the re-run 0a gate passes, `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs"
   .devloop/state/<slug>/discuss.done` then re-drop
   it exactly as 0a's own write does (stamped `artifact=<sha1>` of INTENT.md when it exists,
   timestamp-only otherwise) — `discuss.done` was deliberately *kept* in step 1 above, so 0a's own
   `--once` drop alone is a no-op against it; without this explicit refresh the stamp would stay
   pinned to the pre-re-gate INTENT.md forever, and the next resume's hash-continuity check (above)
   would find a permanent mismatch and clear every marker downstream of `discuss.done` on every
   future resume.
4. **No-progress abort — a byte-compare is the loop bound.** For each of `.devloop/state/<slug>.intent.snap`
   vs `<FR>/specs/<slug>/INTENT.md`, and `.devloop/state/<slug>.assumptions.snap` vs
   `<FR>/specs/<slug>/ASSUMPTIONS.md`: neither snapshot nor live file existing means unchanged; snapshot
   absent but the live file now existing means progress; when both exist, `node
   "${CLAUDE_PLUGIN_ROOT}/scripts/hash-match.mjs" files <snapshot> <live-file>` — exit 0 = identical
   bytes (unchanged), nonzero = progress. If INTENT.md and ASSUMPTIONS.md are both unchanged after the re-entry, the ledger
   recorded nothing new (discuss's already-recorded dedup dropped a repeat discovery) → **stop** and
   surface: the same discovery is cycling without the ledger moving. This bound is the deliberate
   sibling of replan-decision's strictly-shrinking rule and the heal loop's no-progress abort. The
   ≤10-Q budget bounds Q-growth, so no separate re-gate counter exists. Clear both snapshot copies
   either way: `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/<slug>.intent.snap
   .devloop/state/<slug>.assumptions.snap`.
5. **Continue forward from spec** — step 2 (the spec skill's revise-not-replace rules take over on
   the SPEC.md still on disk) → **step 2a** (the re-authored `## AC mapping` must re-pass the import
   gate — a re-spec can write a fresh `narrowed` row) → **step 2b** (the spec-completeness pass
   re-runs against the revised SPEC — this is a live pass through the seam, not a marker-driven
   resume, so 2b's resume-skip never applies here) → step 3 → the step-4 seam → step 5 → step 6.
   Step 1 (the feature
   root) is already established — its always-run checkout is an idempotent no-op mid-re-gate. Each
   marker re-drops only at its stage's normal gate — no special-case drops here.

7. **Commit the process artifacts** (before handing off to ship). spec/plan write inline and the
   implementer commits only code+tests, so `SPEC.md`/`PLAN.md`/`VERIFY.md` are still uncommitted —
   ship's PR body links to `specs/<slug>/SPEC.md` (a repo-relative GitHub link, resolved against the
   pushed branch — never FR-prefixed), which must be in git history to resolve. Commit
   them onto the feature branch/worktree — **never `git -C <FR> add specs/<slug>` bare**, so the add stays the
   explicit file list below rather than sweeping in whatever else a stage left in the directory
   (that enumeration is what keeps archive mode SPEC-only). The add **scope is policy-conditional**
   on the project's process-docs retention directive, checked with the pinned directive check
   (byte-identical to the one ship's archive step calls — the pattern lives in `section-match.mjs`,
   not restated here): `node "${CLAUDE_PLUGIN_ROOT}/scripts/section-match.mjs" directive
   <FR>/.devloop/CONSTITUTION.md process-docs-keep` (FR-seated when FR resolves — the worktree's own
   checkout carries the same branch-riding CONSTITUTION.md).
   - **Directive matches** (`<FR>/.devloop/CONSTITUTION.md` carries the verbatim `Process docs: keep` principle) — today's
     behavior, unchanged: `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path
     specs/<slug>/*.md -m "docs(<slug>): pipeline artifacts" --root <FR>` (omit `--root` when in-tree;
     the `--path` glob stays root-relative — commit-if-staged resolves it against `--root` itself).
   - **Otherwise** (default — `<FR>/.devloop/CONSTITUTION.md` absent, silent, or only a prose variant; prose variants
     are **not** honored, this is a deterministic check, never a model judgment) — **archive mode,
     SPEC.md only**: `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path
     specs/<slug>/SPEC.md -m "docs(<slug>): pipeline artifacts" --root <FR>` (omit `--root` when in-tree). ship's PR body links `specs/<slug>/SPEC.md`, so it must
     reach git history regardless of policy; the other process docs (INTENT/RESEARCH/PLAN/VERIFY/
     REVIEW/ASSUMPTIONS) are ephemeral in archive mode — retained only when the CONSTITUTION directive says
     so, and otherwise swept by ship to a machine-local `.devloop/archive/` after the push succeeds.

   Either branch calls the same `commit-if-staged.mjs` helper (exit 0 covers both committed and
   nothing-to-commit; a nonzero exit is a real git failure — stop and surface it), which makes the
   commit
   idempotent (a resume that re-enters here with nothing new to commit is a no-op, not a `git commit`
   error), and the same **`docs(` type, never `feat(`** — the TDD hook only scrutinizes `feat(<scope>):`
   subjects. (This runs *after* verify so it never pollutes the verifier's git-log TDD-pair scan.)
   *(init writes the `.devloop/state/` + `.devloop/archive/` gitignore entries at bootstrap; doctor
   flags tracked `.devloop/state/` files as a git-hygiene finding.)*

8. **Stop at the ship boundary.** Do **not** invoke ship — it is `disable-model-invocation` by
   design (pushing the branch + opening the PR is the human checkpoint). Report that the feature is
   verified and ready, and instruct per the Handoff below: run `/clear` (or start a new session) for
   fresh context, then `/devloop:ship <feature-name>` to push the branch and open the PR.

**Stop report (the shared unattended-run stop notification — not heal-specific).** Whenever drive
halts, emit **one clearly-delimited final report**:
- **What stopped** — the stage.
- **Why** — the artifact / BLOCK / failing rows, or the `REGATE` line verbatim.
- **The next command** — to resume or repair.
- **The durable record** — the user can find later (the `.devloop/state/<slug>/*.done` markers already
  on disk, `specs/<slug>/VERIFY.md` (FR-seated when FR resolves — see **Resolve the feature root**
  above), and any `.devloop/state/` state such as
  `.devloop/state/<slug>.heal-replan`, `.devloop/state/<slug>.plan-replan`,
  `.devloop/state/<slug>.plan.snap`, or `.devloop/state/<slug>.import-ack`).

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
  plan-only re-plan per contract version, then a notified stop.
- **The REGATE re-entries** (the plan-only route and the global re-gate) — re-run stages on a
  recorded discovery; the global path is bounded by the ledger no-progress abort, and return
  site 3's route into the plan-only path by the `.devloop/state/<slug>.plan-replan` one-shot.

Everything else fails closed rather than blind-retrying.
<!-- Resume core + doctor built: `.done` markers (atomic write via scripts/atomic-write.mjs),
     `.devloop/state/active` pointer, resume-entry, fail-closed on inconsistent state, and the pre-resume doctor
     (marker/artifact consistency + safe-fix, dirty-tree preserve + fail-closed-unattended, git hygiene).
     PROGRESS.md (a derived per-task snapshot) is deliberately unbuilt: nothing consumes it and resume
     derives from markers + git. Build it when a consumer exists. -->

## Handoff

Terminal state is **"verified PASS, ready to ship"** — drive stops one deliberate step short of the
side effect. Tell the user: run `/clear` (or start a new session) for fresh context, then
`/devloop:ship <feature-name>`; the PR is the checkpoint. If verify carried any `MANUAL` named-hole
rows, name them so the shipper knows what the PR will surface.
