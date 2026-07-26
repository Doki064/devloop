---
name: init
description: This skill should be used when the user wants to bootstrap a repo for the devloop pipeline — when they say "init devloop", "bootstrap this repo", "set up devloop here", "initialize the roadmap and constitution", or invoke /devloop:init. Classifies the repo greenfield vs brownfield, scaffolds the committed `.devloop/` durables (ROADMAP.md, CONSTITUTION.md) without ever clobbering an existing file, and commits the scaffold so the pipeline has a clean base commit to build on.
argument-hint: "[auto]"
allowed-tools:
  - Read
  - Write
  - Glob
  - Grep
  - Bash
  - AskUserQuestion
---

# init — bootstrap the repo for the devloop pipeline

Establish the two `.devloop/` durables the rest of the pipeline reads: **ROADMAP.md** (cross-feature
index) and **CONSTITUTION.md** (thin principles). init is **repo-level, run once** — not a per-feature
pipeline stage, so it writes **no `.done` marker**: the presence of `.devloop/ROADMAP.md` / `.devloop/CONSTITUTION.md` *is*
the idempotency signal (drive re-checks it each run, a re-invocation keeps what exists). Every write is
**never-clobber** — an existing durable is left byte-untouched and reported "kept".

**Mode:** an `auto` token in the invocation (mirroring discuss's convention) selects autonomous mode;
token absent → interactive; also autonomous when AskUserQuestion is absent from the available tools (a
call returns `No such tool available: AskUserQuestion`).

## Process

1. **Ensure a git repo, then classify greenfield vs brownfield** — the only auto-detect axis.
   - **Deterministic floor.** Not a git repo (`git rev-parse --git-dir` fails) → `git init` first
     (the pipeline is git-derived end-to-end; a bare directory is by definition greenfield). Then:
     unborn HEAD (`git rev-parse --verify --quiet HEAD` fails) **or** zero tracked files
     (`git ls-files` empty) → **greenfield**.
   - **Above the floor, model judgment** with a stated rule: production source present → **brownfield**;
     empty / docs-only scaffold → **greenfield**. **devloop's own artifacts never count as production
     source** — `specs/`, `.devloop/`, `CLAUDE.md` are excluded from the
     signal (guards the own-outputs-feed-the-signal trap: a re-init of an already-bootstrapped greenfield
     repo must still read greenfield). Uncertain → **brownfield** (the path that assumes less).

2. **Per-artifact existence check — never clobber.** Check `.devloop/ROADMAP.md` and `.devloop/CONSTITUTION.md`
   **independently** (Glob/Read). Present → leave byte-untouched, mark "kept".
   Missing → create in step 3. Asymmetric presence (one exists, one missing) creates **only** the
   missing one. Deliberately **not** `atomic-write --once` — its existing-target silent success would
   hide the keep; an explicit per-file check + report is required.

3. **Write only the missing durables**, each per its contract:
   - **`.devloop/ROADMAP.md`** — header row + separator row only, no data rows (a valid state; the lint passes
     it). Format: `${CLAUDE_PLUGIN_ROOT}/skills/init/references/ROADMAP.md`. spec (or a scaffolding
     adapter) mints the first row.
   - **`.devloop/CONSTITUTION.md`** — thin and forward-looking, per
     `${CLAUDE_PLUGIN_ROOT}/skills/init/references/CONSTITUTION.md`. **Hybrid-by-mode:** interactive →
     propose a default principle set (AskUserQuestion) and write what the user confirms/edits;
     autonomous → write the minimal default (the single TDD principle, *"All behavior lands via a
     failing test first"* — already enforced by the TDD hook, so it gates nothing new) and notify.
   - **`.gitignore`** — ensure it carries `.devloop/state/` and `.devloop/archive/` (append only the missing
     lines; create the file if absent — appending is additive, not a clobber). The pipeline's
     machine-local state must never enter git history: drive's artifact-commit scoping and doctor's
     committed-marker git-hygiene finding both assume these entries exist.
   - **Existing CLAUDE.md / docs are never touched** — the same never-clobber posture, no parallel rule.

4. **Self-check — before the commit.** Run the roadmap lint (the fresh scaffold passes):
   `node ${CLAUDE_PLUGIN_ROOT}/scripts/roadmap-lint.mjs .devloop/ROADMAP.md`. A violation in a file init
   **created** is init's own bug — fix the created file and re-run to exit 0. A violation in a
   **kept** file is a pre-existing issue: **report it, never edit the kept file** (never-clobber
   outranks the lint), and continue — init does not fail on it.

5. **Commit the scaffold — always, scoped to init's own files — then report.** `git add` **only** the
   durables init just created plus `.gitignore` if step 3 touched it (by path — never
   `git add -A`/`git add .`; a user's dirty tree is never swept in), then
   `git diff --cached --quiet || git commit -m "chore(init): scaffold devloop durables"`. The
   `git diff --cached --quiet ||` guard makes a nothing-created re-run (both durables kept) a clean
   no-op, not an empty-commit error. Rationale: (a) on unborn HEAD this is the base commit drive
   branches from; (b) an untracked scaffold would trip doctor's dirty-tree BLOCK on the next unattended
   drive — init's own outputs feeding the signal. `chore(` is non-`feat`, so tdd-gate-neutral by
   construction. Hybrid-by-mode: interactive confirms the commit; autonomous commits + notifies.
   Then report per-file **created / kept**, the greenfield/brownfield classification, and the
   next-step hint.

## Handoff

State the next step: `/devloop:drive <feature-name>` (the driver auto-runs init when a repo is
un-bootstrapped, so a standalone init is optional). **Brownfield** additionally hints
`/devloop:learn` to enrich `.devloop/CONSTITUTION.md` and generate the `docs/learn` reference docs from the
existing repo (drive auto-runs it on the next `drive` anyway, so this is optional too), and ALWAYS
includes this adopt pointer in the report — init never detects framework markers itself, so the
condition is phrased to the user, not evaluated by init: "If this repo carries specs from a prior
spec-driven framework (e.g. Spec Kit), `/devloop:adopt` imports them."
<!-- hardened: named exact string (release smoke L6: both init runs read the old "if the repo
carries prior-framework specs" as a skip condition and dropped the hint) -->
Report which durables were created vs kept and the classification, so the user sees exactly what
changed.
