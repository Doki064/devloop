---
name: init
description: This skill should be used when the user wants to bootstrap a repo for the devloop pipeline — when they say "init devloop", "bootstrap this repo", "set up devloop here", "initialize the roadmap and constitution", or invoke /devloop:init. Classifies the repo greenfield vs brownfield, scaffolds the committed `.devloop/` durables (ROADMAP.md, CONSTITUTION.md, CONFIG.md) without ever clobbering an existing file, and commits the scaffold so the pipeline has a clean base commit to build on.
argument-hint: "[auto]"
allowed-tools:
  - Read
  - Write
  - Glob
  - Grep
  - Bash
  - PowerShell
  - AskUserQuestion
---

# init — bootstrap the repo for the devloop pipeline

Establish the three `.devloop/` durables the rest of the pipeline reads: **ROADMAP.md** (cross-feature
index), **CONSTITUTION.md** (thin principles), and **CONFIG.md** (opt-in model tiering + behavior
toggles, scaffolded inert — `${CLAUDE_PLUGIN_ROOT}/skills/init/references/CONFIG.md`). init is **repo-level, run once** — not a per-feature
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

2. **Per-artifact existence check — never clobber.** Check `.devloop/ROADMAP.md`, `.devloop/CONSTITUTION.md`,
   and `.devloop/CONFIG.md` **independently** (Glob/Read). Present → leave byte-untouched, mark "kept".
   Missing → create in step 3. Asymmetric presence (any subset exists, the rest missing) creates
   **only** the missing ones. Deliberately **not** `atomic-write --once` — its existing-target silent
   success would hide the keep; an explicit per-file check + report is required.

3. **Write only the missing durables**, each per its contract:
   - **`.devloop/ROADMAP.md`** — header row + separator row only, no data rows (a valid state; the lint passes
     it). Format: `${CLAUDE_PLUGIN_ROOT}/skills/init/references/ROADMAP.md`. spec (or a scaffolding
     adapter) mints the first row.
   - **`.devloop/CONSTITUTION.md`** — thin and forward-looking, per
     `${CLAUDE_PLUGIN_ROOT}/skills/init/references/CONSTITUTION.md`. **Hybrid-by-mode:** interactive →
     propose a default principle set (AskUserQuestion) and write what the user confirms/edits;
     autonomous → write the minimal default (the single TDD principle, *"All behavior lands via a
     failing test first"* — already enforced by the TDD hook, so it gates nothing new) and notify.
   - **`.devloop/CONFIG.md`** — opt-in per-agent model tiering plus pipeline-behavior toggles, per
     `${CLAUDE_PLUGIN_ROOT}/skills/init/references/CONFIG.md`. Always scaffolded all-default (no
     hybrid-by-mode, no prompt) — a `## Models` table with the seven product-agent rows and a
     `## Behavior` table with the six toggle rows, each with its own pointer line to devloop's
     usage docs (never a plugin-internal path — dead in a consumer repo); the tiering and toggle
     semantics themselves live only in the contract file.
   - **`.gitignore`** — ensure it carries `.devloop/state/`, `.devloop/archive/`, and `.devloop/worktrees/` (append only the missing
     lines; create the file if absent — appending is additive, not a clobber). The pipeline's
     machine-local state must never enter git history: drive's artifact-commit scoping, doctor's
     committed-marker git-hygiene finding, and worktree isolation all assume these entries exist.
   - **Existing CLAUDE.md / docs are never touched** — the same never-clobber posture, no parallel rule.

   <!-- DEFERRED(Phase 6): attended exclusion-set offer on brownfield — versioned .claudeignore / permissions.deny entries for generated files, build artifacts, third-party code. -->

4. **Self-check — before the commit.** Run the roadmap lint (the fresh scaffold passes):
   `node ${CLAUDE_PLUGIN_ROOT}/scripts/roadmap-lint.mjs .devloop/ROADMAP.md`. A violation in a file init
   **created** is init's own bug — fix the created file and re-run to exit 0. A violation in a
   **kept** file is a pre-existing issue: **report it, never edit the kept file** (never-clobber
   outranks the lint), and continue — init does not fail on it.

5. **Commit the scaffold — always, scoped to init's own files — then report.** Run
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path <durable> -m "chore(init): scaffold devloop durables"`,
   repeating `--path <durable>` once per durable init just created plus `.gitignore` if step 3 touched
   it (by path — never `git add -A`/`git add .`; a user's dirty tree is never swept in). Exit 0 covers
   both committed and nothing-to-commit (a nothing-created re-run, all durables kept), so it's a clean
   no-op, not an empty-commit error; nonzero = real git failure, stop and surface it. Rationale: (a) on unborn HEAD this is the base commit drive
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
<!-- hardened: named exact string (live init runs read the old "if the repo carries prior-framework
specs" wording as a skip condition and dropped the hint) -->
Report which durables were created vs kept and the classification, so the user sees exactly what
changed.
