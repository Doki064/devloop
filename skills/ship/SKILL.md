---
name: ship
description: Run the devloop ship stage for a feature — gate on its VERIFY.md PASS verdict, then push the current branch and open a PR. Invoked explicitly (via /devloop:ship, including on the driver's handoff instruction), never auto-selected; it performs a git side effect, so it stays deterministic.
argument-hint: "<feature-name>"
disable-model-invocation: true
allowed-tools:
  - Read
  - Glob
  - Bash
  - Edit
---

# ship — push the branch and open the PR (the human checkpoint)

The terminal Phase-1 stage. Ship does exactly one thing: once a feature has **verified PASS**, it
pushes the current branch and opens a PR — and stops. The PR *is* the human checkpoint, so ship
deliberately never merges, never force-pushes, and never pushes to the default branch. Any manual
acceptance criteria surface in the PR body for a human to resolve there.

## Inputs

The feature name is `$ARGUMENTS` (slash-invoked) or inferred from the conversation / asked when empty.
Slugify it (lowercase, hyphens) → `<slug>` — never `active` or `heal-active` (reserved machine-state
slugs); a collision suffixes `-feature`. `<slug>` only locates the
spec files; ship pushes the **current git branch**, which is not derived from the slug. Read only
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

1. **Preconditions — the already-shipped stop first.** Glob for `specs/<slug>/VERIFY.md`,
   `.devloop/state/<slug>/ship.done`, and `.devloop/state/<slug>/implement.done` **before and independent of** the
   tooling checks below. This feature was **already shipped** on **either** trigger:
   - `ship.done` present and **VERIFY.md absent** — the archive-mode shape: step 9 swept the
     ephemerals.
   - `ship.done` present and **`implement.done` absent** — the keep-mode shape: keep mode archives
     the markers while the docs stay committed, so a present VERIFY.md no longer discriminates. A
     revision cycle re-creates `implement.done` at drive's verify PASS, so a genuinely re-verified
     feature ships normally under drive.

   Either trigger → report "already shipped" (best-effort PR-URL lookup via
   `gh pr list --head "$(git branch --show-current)" --json url --jq '.[0].url'` if `gh` is available; a missing `gh`
   must not block this clean stop) and stop here, cleanly — do not run the tooling checks.
   **Stated fail direction (fail-closed, disclosed).** `implement.done` is written by **drive**
   alone, so a revision executed through *standalone* stages (a standalone `/devloop:verify` PASS, no
   drive) reaches ship with `ship.done` present and `implement.done` absent — and the second trigger
   stops a genuinely re-verified feature. Never silent: the stop report names the recovery — `rm
   .devloop/state/<slug>/ship.done` asserts "this is a new cycle", then re-run `/devloop:ship <feature-name>`.
   Neither trigger firing with VERIFY.md absent is the original gap: stop and tell the user to run
   `/devloop:verify <feature-name>` first (ship needs a verdict to gate on). Once VERIFY.md is
   confirmed present, confirm the tooling is present with a clear message (not a raw error): `gh` is
   on PATH (`command -v gh`) and the repo has an `origin` remote (`git remote get-url origin`).

2. **Gate on the verdict — hard, fail-closed.** Read VERIFY.md. First confirm it is a **`stage=impl`**
   verdict (the header reads `(stage=impl)`) — a `stage=plan` file is a coverage-only check that does
   **not** attest tests pass, so refuse it and tell the user to run `/devloop:verify <feature-name>`
   (impl) first. Then require `## Verdict` to be `PASS`. On `FAIL` (or any BLOCK row), **refuse to
   ship**: surface the failing / BLOCK rows and stop. This is the "ship blocked on verify PASS" gate
   — never paper over it.

3. **Collect the manual named holes + the unrequested advisories.** Gather every trace-matrix row with
   result `MANUAL` (the named holes a human resolves at the PR → checklist in step 7). Also gather the
   `## Reverse trace` → **Unrequested** list — scope-creep notes the verifier raised; they never gate
   (they did not block verify), but they surface in the PR body for the human to accept or trim at the
   checkpoint. Either set may be empty.

4. **Git safety.** Resolve the current branch (`git branch --show-current`) and the default branch
   (`git symbolic-ref --short refs/remotes/origin/HEAD` → strip `origin/`; if that ref is absent,
   fall back to `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`). **If the current
   branch is the default branch, refuse** — tell the user to create a feature branch
   (`git switch -c <feature>`) and re-run. Never `--force`, never merge.
   <!-- DEFERRED(Phase 5): auto-create the feature branch and move commits off the default when the
        user shipped from it (the eventual product behavior); grouped with ship idempotency +
        worktree isolation. For now, refuse and let the user branch. -->
   <!-- dirty-tree / uncommitted-work handling lives in doctor (pre-resume, preserves the tree) — ship
        pushes only commits, so it does not guard the working tree here. -->

5. **Flip the ROADMAP row.** If `.devloop/ROADMAP.md` has a row for `<slug>`, Edit that row's `status` cell to
   `shipped` (Read the file, Edit only the cell — never regenerate the table), then run
   `node ${CLAUDE_PLUGIN_ROOT}/scripts/roadmap-lint.mjs .devloop/ROADMAP.md` — exit 0, or fix the printed
   violation and re-run (a mangled cell must never reach the push) — and
   commit, scoped: `git add .devloop/ROADMAP.md && git diff --cached --quiet || git commit -m "chore(<slug>):
   flip ROADMAP row to shipped"`. Idempotent — row already `shipped` → skip. No `.devloop/ROADMAP.md` or no row
   for this slug → skip, nothing to flip. This runs **before** the push (not step 8's post-push
   `ship.done`) so the flip commit reaches the PR: the push publishes it atomically with the branch, so
   a failed push leaves the flip local-only and the remote honest, while `ship.done` (step 8) stays the
   authoritative post-push shipped signal.

6. **Idempotent push.** Check for an existing PR on this branch:
   `gh pr list --head <current-branch> --json url --jq '.[0].url'`. Push the branch either way with a
   plain (never forced) push: `git push -u origin <current-branch>`. If a PR already exists, report
   its URL and skip creation — the new commits are already pushed.
   <!-- DEFERRED(Phase 5): idempotency hardening beyond this dup-PR check (e.g. reconciling a diverged
        remote, partial-push recovery). -->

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

8. **Mark shipped + clear the active pointer** (only after the push/PR of step 6–7 succeeds — a failed
   push must not look shipped). Drop the terminal marker and retire the in-flight pointer so a later
   doctor/resume sees this feature as done, not mid-flight:
   `date -u +%Y-%m-%dT%H:%M:%SZ | node ${CLAUDE_PLUGIN_ROOT}/scripts/atomic-write.mjs
   .devloop/state/<slug>/ship.done --once` and `rm -f .devloop/state/active`. Both are best-effort — a nonzero exit is
   a **warning, not a failure** (the PR is already open; markers are only resume hints).

9. **Archive the ephemerals** — only if **both** hold, else warn and end the step:

   (a) the push/PR of steps 6–7 succeeded — a failed push must never reach this step (a failed
   push leaves `specs/<slug>/` fully intact and unswept; re-ship gates on the still-present
   VERIFY.md); and

   (b) `.devloop/state/<slug>/ship.done` exists on disk — step 8's marker write is itself best-effort, so
   confirm it landed before sweeping. If `ship.done` is missing, warn "ship.done missing — archive
   skipped" and end the step here (never sweep VERIFY.md before its already-shipped replacement
   signal exists, or a re-ship would strand on the misleading "run verify first" gap).

   When both hold, check the retention directive. If `.devloop/CONSTITUTION.md` exists and this exact grep
   matches (POSIX classes, case-insensitive, numbered-list-prefix tolerant, end-anchored — quoted
   byte-exactly, do not reformat):

   ```
   grep -Eiq '^[[:space:]]*([0-9]+\.[[:space:]]*)?Process docs:[[:space:]]*keep[[:space:]]*$' .devloop/CONSTITUTION.md
   ```

   then the project keeps process docs in branch history — but the **machine state still retires**:
   run the sweep block below **minus the docs loop** (keep its `ts=`/`dest=`/`mkdir -p` setup line
   and the trailing `rmdir`), so only the five `*.done` markers and the four per-cycle
   `.devloop/state/<slug>.*` markers (`heal-replan`, `plan-replan`, `import-ack`, `plan.snap`) move to
   `$dest`
   (same loops, same best-effort posture; the tracked-file guard is a no-op for these, they are
   gitignored). The
   directive governs the *committed docs*; the markers are untracked machine-local resume hints, and
   leaving them makes a later re-drive of this slug resume at "all five present → reconfirm verify"
   and silently drop the revision. Disclose one line ("Process docs: keep — docs stay committed;
   pipeline markers archived") and end the step. Prose variants of the directive
   (bullets, bold, free text) are **not** honored — this is a deterministic, verbatim check with no
   model-judgment fallback, so a missed variant means archive proceeds.

   Otherwise (absent or silent `.devloop/CONSTITUTION.md` = archive default), sweep this feature's
   ephemeral artifacts — its `specs/<slug>/` docs and its `.devloop/state/` markers, by the exact
   filenames enumerated below and nothing else — to a machine-local, timestamped archive directory.
   The sweep is **best-effort**: any nonzero exit is a warning, never a failure (the PR is already
   open, same posture as step 8). The hard invariant is that a **git-tracked file is never moved** —
   the `git ls-files --error-unmatch` guard carried by **all three** loops below leaves tracked files
   in place and their count goes in the ship report (self-protects keep-mode drift and features whose
   docs were already hand-committed). `SPEC.md` (the durable artifact) and `IMPORT.md` (durable
   import provenance) are deliberately **not** in the docs loop's list, and `ship.done` (the local
   shipped hint just written by step 8) is deliberately **not** in the marker loop's. The four
   `.devloop/state/<slug>.*` markers **are** swept: they are per-cycle state, so the next revision
   cycle re-earns both re-plan budgets, must re-acknowledge any import divergence at drive's step 2a,
   and starts a fresh T-id continuity baseline (drive's plan gate re-seeds `plan.snap` on its next
   lint-passing plan).

   ```
   ts=$(date -u +%Y%m%dT%H%M%SZ); dest=.devloop/archive/<slug>/$ts; mkdir -p "$dest"
   for f in INTENT.md RESEARCH.md PLAN.md VERIFY.md REVIEW.md ASSUMPTIONS.md PROGRESS.md; do
     p="specs/<slug>/$f"; [ -e "$p" ] || continue
     git ls-files --error-unmatch "$p" >/dev/null 2>&1 && continue
     mv "$p" "$dest/"
   done
   for f in discuss.done research.done spec.done plan.done implement.done; do
     p=".devloop/state/<slug>/$f"; [ -e "$p" ] || continue
     git ls-files --error-unmatch "$p" >/dev/null 2>&1 && continue
     mv "$p" "$dest/"
   done
   for m in heal-replan plan-replan import-ack plan.snap; do
     p=".devloop/state/<slug>.$m"; [ -e "$p" ] || continue
     git ls-files --error-unmatch "$p" >/dev/null 2>&1 && continue
     mv "$p" "$dest/"
   done
   rmdir "$dest" 2>/dev/null || true
   ```

   No new state file marks the sweep — the archive directory itself is the evidence (no
   `archive.done`). Derive the tracked-left count for the report from what remains under
   `specs/<slug>/` besides `SPEC.md` and `IMPORT.md` (`ls specs/<slug>/`) — the sweep block itself
   is silent about skips.

## Handoff

Report the PR URL and stop. This is the terminal stage — **human PR review is the checkpoint**;
ship does not merge. If any `MANUAL` rows were carried in, name them so the reviewer knows what to
resolve before merging. If step 9 swept, mention the archive location in the report ("ephemerals
archived to `.devloop/archive/<slug>/<ts>/` — machine-local; SPEC stays in `specs/<slug>/`") and the
count of any tracked files left in place. The pipeline is done: tell the user to run `/clear` (or
start a new session) for fresh context before starting the next feature.
