---
name: ship
description: Run the devloop ship stage for a feature — gate on its VERIFY.md PASS verdict, then push the current branch and open a PR. Invoked explicitly (via /devloop:ship, including on the driver's handoff instruction), never auto-selected; it performs a git side effect, so it stays deterministic.
argument-hint: "<feature-name>"
disable-model-invocation: true
allowed-tools:
  - Read
  - Glob
  - Bash
  - PowerShell
  - Edit
---

# ship — push the branch and open the PR (the human checkpoint)

The terminal Phase-1 stage. Ship does exactly one thing: once a feature has **verified PASS**, it
pushes the current branch and opens a PR — and stops. The PR *is* the human checkpoint, so ship
deliberately never merges, never force-pushes, and never pushes to the default branch. Any manual
acceptance criteria surface in the PR body for a human to resolve there.

## Inputs

The feature name is `$ARGUMENTS` (slash-invoked) or inferred from the conversation / asked when empty.
Slugify it (lowercase, hyphens) → `<slug>` — never `active`, `heal-active`, `stage-active`, or `kill`
(reserved machine-state slugs); a collision suffixes `-feature`. `<slug>` only locates the
spec files; ship pushes the **current git branch**, which is not derived from the slug. Resolve the
feature root next (Process step 1) — the paths below seat at `<FR>/specs/<slug>/…` /
`<FR>/.devloop/…` when a worktree exists, and stay today's relative paths in-tree. Read only
this feature's bounded set — never the whole project:

- `specs/<slug>/VERIFY.md` — the gate. Read its header `stage`, its `## Verdict`, any `MANUAL`
  trace-matrix rows, and the `## Reverse trace` → **Unrequested** advisory list (scope-creep notes to
  echo for the human; never a gate).
- `specs/<slug>/SPEC.md` — the Goal line, for the PR title/body.
- `specs/<slug>/ASSUMPTIONS.md` if present — defaults chosen without the user (autonomous degrade);
  every entry goes into the PR body for human confirmation, `[irreversible]` entries first. Absent
  file = no assumptions were taken.
- `.devloop/ROADMAP.md` if present — this feature's row, whose `status` step 5 flips to `shipped`.
- `.devloop/CONSTITUTION.md` if present — the process-docs retention directive (absent/silent = archive
  default; see step 9).

The VERIFY.md format is defined in `${CLAUDE_PLUGIN_ROOT}/skills/verify/references/VERIFY.md`;
read the verdict and rows against that schema rather than guessing.

## Process

1. **Resolve the feature root, then the already-shipped stop.** Run
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/feature-root.mjs" <slug>` → `<FR>`. Empty output = in-tree
   (`<FR>` is the repo root; keep today's relative paths for the rest of this process). A printed
   absolute path = worktree mode — seat every artifact read and git op below at `<FR>`. Exit 2 =
   ambiguous — stop and surface the helper's error verbatim, never guess.

   Glob for `<FR>/specs/<slug>/VERIFY.md` (in-tree: `specs/<slug>/VERIFY.md`),
   `.devloop/state/<slug>/ship.done`, and `.devloop/state/<slug>/implement.done` (the two markers stay
   main-root — machine state, never FR-seated) **before and independent of** the
   tooling checks below. This feature was **already shipped** on **either** trigger:
   - `ship.done` present and **VERIFY.md absent** — the archive-mode shape: step 9 swept the
     ephemerals.
   - `ship.done` present and **`implement.done` absent** — the keep-mode shape: keep mode archives
     the markers while the docs stay committed, so a present VERIFY.md no longer discriminates. A
     revision cycle re-creates `implement.done` at drive's verify PASS, so a genuinely re-verified
     feature ships normally under drive.

   Either trigger → report "already shipped" (best-effort PR-URL lookup: run
   `git -C <FR> branch --show-current` (in-tree: plain `git branch --show-current`) for the current
   branch — the FEATURE tree's branch, not the main checkout's — then, if `gh` is available,
   `gh pr list --head <branch> --json url --jq '.[0].url'` using that branch — a missing `gh`
   must not block this clean stop) and stop here, cleanly — do not run the tooling checks.
   **Stated fail direction (fail-closed, disclosed).** `implement.done` is written by **drive**
   alone, so a revision executed through *standalone* stages (a standalone `/devloop:verify` PASS, no
   drive) reaches ship with `ship.done` present and `implement.done` absent — and the second trigger
   stops a genuinely re-verified feature. Never silent: the stop report names the recovery —
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/<slug>/ship.done` asserts
   "this is a new cycle", then re-run `/devloop:ship <feature-name>`.
   Neither trigger firing with VERIFY.md absent is the original gap: stop and tell the user to run
   `/devloop:verify <feature-name>` first (ship needs a verdict to gate on). Once VERIFY.md is
   confirmed present, confirm the tooling is present with a clear message (not a raw error): `gh` is
   on PATH (`gh --version`) and the repo has an `origin` remote (`git remote get-url origin`).

   **The full-restart crash state — a deliberate fall-through, not a third trigger.** All three of
   `ship.done`, VERIFY.md, and `implement.done` present is byte-identical to a legitimate
   revision-cycle re-ship (`implement.done` is re-created at drive's verify PASS and nothing clears
   `ship.done`) — including a crash **after step 8's `ship.done` write** on a prior run of THIS cycle
   (the pointer clear may or may not have completed). Neither trigger above fires on it (both require
   VERIFY.md or `implement.done` absent), so this state deliberately runs the full steps 2-9 again:
   step 2 gates on the still-present PASS, step 6's push no-ops on no new commits, the dup-PR check
   finds the still-open PR from the crashed run, step 8's state-clear call clears the active
   pointer (healing a crash that left it set — the `ship.done` write itself is a `--once` no-op on
   this path), and step 9's sweep completes. The fall-through heals the crash
   **while the crashed run's PR is still open**; a genuinely new revision cycle (new commits since the
   crash) still ships normally through the same path — no special-case code needed either way.

2. **Arm the stage guard, then gate on the verdict — hard, fail-closed.** Two separate shell tool calls, in
   order — `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/stage-active` then
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --line ship --line <slug>
   .devloop/state/stage-active` (never combine them — one Bash call chaining both with `&&`/`;`
   COUNTS as combining: `hooks/scripts/stage-guard.mjs` denies a rewrite of a live marker, so a
   single marker-write call would be denied outright under a stale marker and this run would then
   execute under whatever stage that marker names).
   <!-- hardened: named exact string (a live driver chained the clear and arm calls in one shot) -->
   While armed, the hook enforces
   ship's git-safety rules (no force-push, no autonomous rebase, no PR merge, no publishing without a
   verified PASS or from the default branch). **Clear it
   (`node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/stage-active`) on
   every path out of this skill past this point** — each stop below names it explicitly; the one
   success path is step 8.

   Read VERIFY.md (`<FR>/specs/<slug>/VERIFY.md`; in-tree: `specs/<slug>/VERIFY.md`). First confirm it is a **`stage=impl`**
   verdict (the header reads `(stage=impl)`) — a `stage=plan` file is a coverage-only check that does
   **not** attest tests pass, so clear the guard and refuse it, telling the user to run
   `/devloop:verify <feature-name>` (impl) first. Then require `## Verdict` to be `PASS`. On `FAIL`
   (or any BLOCK row), **clear the guard and refuse to ship**: surface the failing / BLOCK rows and
   stop. This is the "ship blocked on verify PASS" gate — never paper over it.

3. **Collect the manual named holes + the unrequested advisories.** Gather every trace-matrix row with
   result `MANUAL` (the named holes a human resolves at the PR → checklist in step 7). Also gather the
   `## Reverse trace` → **Unrequested** list — scope-creep notes the verifier raised; they never gate
   (they did not block verify), but they surface in the PR body for the human to accept or trim at the
   checkpoint. Either set may be empty.

4. **Git safety.** Resolve the current branch (`git -C <FR> branch --show-current`; in-tree: plain
   `git branch --show-current`) — the FEATURE tree's branch — and the default branch
   (`git symbolic-ref --short refs/remotes/origin/HEAD` → strip `origin/`; if that ref is absent,
   fall back to `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name` — repo-global,
   unseated: shared across every worktree of this repo). **If the current
   branch is the default branch, clear the stage guard
   (`node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/stage-active`) and
   refuse** — tell the user to create a feature branch there (`git -C <FR> switch -c <feature>`; in-tree: `git switch -c <feature>`) and re-run. Never
   `--force`, never merge.
   <!-- DEFERRED(Phase 6): auto-create the feature branch and move commits off the default when the
        user shipped from it (the eventual product behavior); grouped with ship idempotency. For now,
        refuse and let the user branch. -->
   <!-- dirty-tree / uncommitted-work handling lives in doctor (pre-resume, preserves the tree) — ship
        pushes only commits, so it does not guard the working tree here. -->

5. **Flip the ROADMAP row.** If `<FR>/.devloop/ROADMAP.md` (in-tree: `.devloop/ROADMAP.md`) has a row
   for `<slug>`, Edit that row's `status` cell to
   `shipped` (Read the file, Edit only the cell — never regenerate the table), then run
   `node ${CLAUDE_PLUGIN_ROOT}/scripts/roadmap-lint.mjs <FR>/.devloop/ROADMAP.md` (in-tree:
   `.devloop/ROADMAP.md`) — exit 0, or fix the printed
   violation and re-run (a mangled cell must never reach the push) — and
   commit, scoped:
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path .devloop/ROADMAP.md -m
   "chore(<slug>): flip ROADMAP row to shipped" --root <FR>` (in-tree: omit `--root`) — exit 0 covers
   both committed and nothing-to-commit;
   nonzero = real git failure, stop and surface it. Idempotent — row already `shipped` → skip. No `<FR>/.devloop/ROADMAP.md` or no row
   for this slug → skip, nothing to flip. This runs **before** the push (not step 8's post-push
   `ship.done`) so the flip commit reaches the PR: the push publishes it atomically with the branch, so
   a failed push leaves the flip local-only and the remote honest, while `ship.done` (step 8) stays the
   authoritative post-push shipped signal.

6. **Idempotent push.** Check for an existing PR on this branch:
   `gh pr list --head <current-branch> --json url --jq '.[0].url'` (repo-global, unseated — same
   remotes across every worktree). Push the branch either way with a
   plain (never forced) push: `git -C <FR> push -u origin <current-branch>` (in-tree: plain
   `git push -u origin <current-branch>`). If a PR already exists, report
   its URL and skip creation — the new commits are already pushed.

   **On a diverged remote** (the plain push fails because the remote branch moved — another push, a
   PR-side rebase, or a force-push by someone else), **clear the stage guard
   (`node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/stage-active`) and stop and surface it**: show the divergence (the
   push's own error names it) and let the human resolve it — **never force-push, never rebase
   autonomously**. Once resolved, recovery is simply a plain re-push (already idempotent above, no
   special-case code needed): re-run `/devloop:ship <feature-name>`, which reaches this step again and
   pushes cleanly. A **partial push** (the transfer itself was interrupted mid-flight) recovers the
   same way — a plain re-push either completes it or, if the ref already landed, no-ops.

7. **Open the PR** (only if none exists). `gh pr create --base <default> --head <current-branch>`
   with:
   - **Title:** the SPEC Goal, one line.
   - **Body**, lean and fixed-shape — no transcript, no ceremony:
     - the verify verdict and AC pass/fail counts;
     - a `## Manual checks` checklist of the `MANUAL` named-hole rows (omit the section if none);
     - an `## Unrequested changes` section listing the VERIFY.md **Unrequested** advisories verbatim,
       flagged as advisory scope-creep for the human to accept or trim (omit the section if none) —
       these never gated the ship, they are surfaced for the checkpoint decision;
     - an `## Assumptions` section surfacing every `specs/<slug>/ASSUMPTIONS.md` entry verbatim,
       `[irreversible]` entries first (omit the section when the file is absent) — the human confirms
       or vetoes the autonomous defaults here, per the ASSUMPTIONS contract in
       `${CLAUDE_PLUGIN_ROOT}/skills/discuss/references/ASSUMPTIONS.md`;
     - a link to `specs/<slug>/SPEC.md`.

8. **Mark shipped + clear the active pointer + clear the stage guard** (only after the push/PR of step
   6–7 succeeds — a failed push must not look shipped). Drop the terminal marker and retire the
   in-flight pointer so a later doctor/resume sees this feature as done, not mid-flight:
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs" --stamp --once
   .devloop/state/<slug>/ship.done` and
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/active .devloop/state/stage-active`.
   All are best-effort — a nonzero exit is a **warning, not a failure** (the PR is already open;
   markers are only resume hints). This is the one success path out of step 2's arming — every stop
   above already cleared the guard on its own way out.

9. **Archive the ephemerals** — only if **both** hold, else warn and end the step:

   (a) the push/PR of steps 6–7 succeeded — a failed push must never reach this step (a failed
   push leaves `<FR>/specs/<slug>/` (in-tree: `specs/<slug>/`) fully intact and unswept; re-ship gates
   on the still-present VERIFY.md); and

   (b) `.devloop/state/<slug>/ship.done` exists on disk — step 8's marker write is itself best-effort, so
   confirm it landed before sweeping. If `ship.done` is missing, warn "ship.done missing — archive
   skipped" and end the step here (never sweep VERIFY.md before its already-shipped replacement
   signal exists, or a re-ship would strand on the misleading "run verify first" gap).

   When both hold, check the retention directive. If `<FR>/.devloop/CONSTITUTION.md` (in-tree:
   `.devloop/CONSTITUTION.md`) exists, run
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/section-match.mjs" directive <FR>/.devloop/CONSTITUTION.md
   process-docs-keep` (in-tree: `.devloop/CONSTITUTION.md`) — exit 0 means the directive is present (the check is the same case-insensitive,
   numbered-list-prefix-tolerant, end-anchored pattern the grep it replaces used; the pattern is pinned
   inside the helper, never caller-supplied).

   When it matches, the project keeps process docs in branch history — but the **machine state still
   retires**: run `node "${CLAUDE_PLUGIN_ROOT}/scripts/archive-sweep.mjs" <slug> --keep-docs --root <FR>`
   (in-tree: omit `--root`), which
   moves only the five `*.done` markers and the five per-cycle `.devloop/state/<slug>.*` markers
   (`heal-replan`, `plan-replan`, `import-ack`, `plan.snap`, `base`) to the timestamped archive dir —
   the docs loop is skipped entirely, same best-effort posture; the tracked-file guard is a no-op for
   these, they are gitignored. The
   directive governs the *committed docs*; the markers are untracked machine-local resume hints, and
   leaving them makes a later re-drive of this slug resume at "all five present → reconfirm verify"
   and silently drop the revision. Disclose one line ("Process docs: keep — docs stay committed;
   pipeline markers archived") and end the step. Prose variants of the directive
   (bullets, bold, free text) are **not** honored — this is a deterministic, verbatim check with no
   model-judgment fallback, so a missed variant means archive proceeds.

   Otherwise (absent or silent `<FR>/.devloop/CONSTITUTION.md` = archive default), sweep this feature's
   ephemeral artifacts — its `<FR>/specs/<slug>/` (in-tree: `specs/<slug>/`) docs and its
   `.devloop/state/` markers (always main-root — machine state), by the exact
   filenames `archive-sweep.mjs` enumerates and nothing else — to a machine-local, timestamped archive
   directory (always main-root `.devloop/archive/`): run
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/archive-sweep.mjs" <slug> --root <FR>` (in-tree: omit
   `--root`).
   The sweep is **best-effort**: any nonzero exit is a warning, never a failure (the PR is already
   open, same posture as step 8). The hard invariant is that a **git-tracked file is never moved** —
   the helper's own `git ls-files --error-unmatch` guard leaves tracked files in place and it prints
   the count of skipped-tracked files to stdout; carry that count into the ship report (self-protects
   keep-mode drift and features whose docs were already hand-committed). `SPEC.md` (the durable
   artifact) and `IMPORT.md` (durable import provenance) are deliberately **not** in the docs list, and
   `ship.done` (the local shipped hint just written by step 8) is deliberately **not** in the marker
   list. The five `.devloop/state/<slug>.*` markers **are** swept: they are per-cycle state, so the
   next revision cycle re-earns both re-plan budgets, must re-acknowledge any import divergence at
   drive's step 2a, starts a fresh T-id continuity baseline (drive's plan gate re-seeds `plan.snap` on
   its next lint-passing plan), and drops `.base` (the branch-point ref) — drive's feature-root step records
   a fresh one on the next cycle's create arm (worktree-start's create path, or branch-start when in-tree), re-bounding tdd-gate/doctor-scan/heal-guard's
   ranged TDD scans to the new cycle rather than leaving them pointed at a now-archived one.

   Each invocation mints its own timestamp, so a crash mid-sweep followed by the fall-through re-run
   can split one cycle's ephemerals across two `.devloop/archive/<slug>/<ts>/` dirs — nothing is lost
   (the helper skips files already moved), just split; disclose it in the Handoff line when it happens.

   No new state file marks the sweep — the archive directory itself is the evidence (no
   `archive.done`). The tracked-left count for the ship report is the skipped-tracked count
   `archive-sweep.mjs` printed; enumerate what remains under `<FR>/specs/<slug>/` (in-tree:
   `specs/<slug>/`) via Glob if useful context for the report (typically just `SPEC.md` and
   `IMPORT.md`).

10. **Remove the worktree — worktree mode only** (`<FR>` printed a path in step 1; in-tree: skip this
    step entirely). Only once step 9 has actually swept (not when it warned and skipped, e.g. missing
    `ship.done`). Run `git -C <FR> status --porcelain`. Any line naming an **untracked path under
    `specs/<slug>/`**, or **any modified tracked file**, means keep the worktree: warn, naming the
    offending paths, and stop — never remove. Otherwise run `git worktree remove --force <FR>` — the
    branch is deliberately kept (the PR lifecycle owns it), only the checkout goes. A removal failure
    warns and never blocks; the PR is already open either way.

## Handoff

Report the PR URL and stop. This is the terminal stage — **human PR review is the checkpoint**;
ship does not merge. If any `MANUAL` rows were carried in, name them so the reviewer knows what to
resolve before merging. If step 9 swept, mention the archive location in the report ("ephemerals
archived to `.devloop/archive/<slug>/<ts>/` — machine-local; SPEC stays committed in `specs/<slug>/`
on the branch" — or, when a crash split the sweep, both `<ts>/` dirs) and the
count of any tracked files left in place. In worktree mode, mention step 10's outcome — worktree
removed (SPEC.md/IMPORT.md remain on the branch, not on disk, until the branch is checked out again)
or kept with the reason (untracked/modified paths named). The pipeline is done: tell the
user to run `/clear` (or start a new session) for fresh context before starting the next feature.
