---
name: adopt
description: This skill should be used to import feature specs already authored in a prior spec-driven framework (currently GitHub Spec Kit) into devloop — when the user says "import my spec kit specs", "adopt existing framework specs", "bring my .specify specs into devloop", or the repo carries a `.specify/` marker. Detects the `.specify/` marker, enumerates its per-feature specs, and — attended — mints a `planned` ROADMAP row plus an IMPORT.md `## Source` seed per feature, then stops at scaffold; the user drives each seeded slug afterward through the normal pipeline. The Spec Kit originals are never touched.
argument-hint: ""
allowed-tools:
  - Read
  - Write
  - Edit
  - Glob
  - Grep
  - Bash
  - AskUserQuestion
---

# adopt — import a prior framework's feature specs into devloop

A standalone, drive-free scaffolder. It detects a supported prior-framework marker, enumerates the
framework's per-feature specs, and — attended — mints a `planned` ROADMAP row plus a per-feature
`IMPORT.md ## Source` seed for each confirmed feature, then **stops at scaffold** — it never runs
plan/implement/verify and never invokes drive. The user drives each scaffolded slug afterward, at
which point spec flips its row `planned` → `active` and re-authors from the seeded source.

## Inputs

- No argument — `adopt` autodetects the marker and enumerates candidates itself; there is nothing for
  the invoker to supply (hence the empty argument-hint). Mode is not arg-selected: like `decompose`, the
  headless degrade keys on `AskUserQuestion` availability, not on an `auto` token.
- `.devloop/ROADMAP.md` — **required** (this skill mints rows into it). Absent → the repo is not
  devloop-initialized: **stop and report "run `/devloop:init` first"**. This is a leaf skill; it must
  never create the `init`-owned file (init is the sole ROADMAP file-creator).

## Step 1 — detect

`Glob` for `.specify/` at repo root. Absent → report "no supported prior-framework marker found" and
stop (a false negative costs nothing). `.devloop/ROADMAP.md` absent → stop per Inputs above.

## Step 2 — enumerate

`Glob` repo-root `specs/*/spec.md` and keep only dirs whose name matches `^\d{3,}-` (Spec Kit's
zero-padded ≥3-digit sequential feature dirs).

**Own-outputs guard (case-independent — do NOT rely on `spec.md` vs `SPEC.md` case; they are the
same file on a case-insensitive filesystem).** Exclude any candidate dir that already contains a
devloop artifact whose name doesn't collide case-insensitively with a Spec Kit file: `IMPORT.md`,
`INTENT.md`, or `ASSUMPTIONS.md`. A genuine Spec Kit dir never carries these; a
coincidentally digit-prefixed devloop feature (e.g. `404-page`) does. The `.specify/` gate (step 1)
plus this artifact-exclusion is what prevents re-detecting devloop's own outputs — never filename case
alone. (Re-run/double-import of an *already-adopted* feature is caught separately by step 3's
collision-flag: its slug is the *stripped* `user-auth`, which never matches this `^\d{3,}-` filter.)

**Timestamp-mode skip.** A dir matching `^\d{8}-\d{6}-` is Spec Kit's opt-in `--timestamp` layout —
out of pilot scope. Skip it and note it in the summary; do not offer it for import.

Zero candidates remaining → report "Spec Kit detected but no importable feature specs" and stop.

## Step 3 — derive slugs, flag collisions

Strip the leading `\d+-` numeric prefix from each candidate dir name to get the devloop slug
(`003-user-auth` → `user-auth`) — never `active` or `heal-active` (reserved machine-state slugs);
a collision suffixes `-feature`. Flag sibling-vs-sibling collisions, collisions against a pre-existing
ROADMAP row, **and collisions against an existing `specs/<slug>/` directory on disk** (`Glob` them):
rows are minted by spec, so a discussed-but-unspecced feature has a dir but no row — and a
pre-existing non-prefixed foreign `specs/<slug>/` carrying its own `spec.md` is exactly the
case-insensitive clobber the disjoint-slug rule below exists to prevent. Present the full
`<dir> → <slug>` mapping.

**Disambiguation must stay disjoint from the Spec Kit dir names.** Resolve a collision with a suffix
(`user-auth-2`) or an attended rename — **never** fall back to the prefixed dir name (`003-user-auth`).
That name equals the Spec Kit dir `specs/003-user-auth/` itself. Reusing it would co-locate devloop's
later artifacts (`RESEARCH.md`, `SPEC.md`, …) in the same directory tree as Spec Kit's (`research.md`,
`spec.md`, …) — a clobber on any case-insensitive filesystem, and the exact hazard this disjoint-slug
rule exists to avoid.

Because the strip is deterministic, a re-run derives the same slug for the same feature, so this same
collision-flag also catches an already-imported feature on a re-run — attended-visible, not a silent
double-import.

## Step 4 — attended confirm

Present via `AskUserQuestion` (recommendation-first): the feature→slug mapping, any flagged
collisions, and the offer to import all features or a subset.

**Headless degrade (AskUserQuestion unavailable).** A genuine multi-feature import with no
confirmation available **stops-and-surfaces** — report "N-feature import needs attended confirmation
— re-run interactively" and write nothing (no ROADMAP row, no IMPORT.md). **Any flagged collision
(step 3) takes the same posture**: collision resolution is attended-only, and proceeding would
double-import an already-adopted feature, merge two same-slug siblings, or seed into an unrelated
feature's `specs/<slug>/` dir — report the colliding slug and stop. A lone single feature
with no collision may proceed headless (the same end-state as a `--from` import, which already
proceeds headless).

## Step 5 — mint all rows, lint once, commit — before seeding

Mint all confirmed features' ROADMAP rows in **one edit pass**, before writing any per-feature seed.
Per row, per the schema in `${CLAUDE_PLUGIN_ROOT}/skills/init/references/ROADMAP.md`:
- `status = planned`
- `goal` derived from that spec's title or primary user scenario
- `Boundary` derived from that spec's `## Requirements` / `## Success Criteria` — Spec Kit has no
  In-Scope/Out-of-Scope section, so this is author judgment from those sections, **never left empty**
  (roadmap-lint rejects an empty Boundary)
- `risk` = author judgment (low/med/high)
- `depends = []` — no inter-feature dependency is inferred at import; the user adds one later if
  needed

Row form is EXACTLY the six-column schema:
`| <slug> | planned | <goal> | <risk> | [<dep>, ...] | <boundary> |`

Then run `node ${CLAUDE_PLUGIN_ROOT}/scripts/roadmap-lint.mjs .devloop/ROADMAP.md` **once**, with every
confirmed row present (lint resolves `depends[]` against every row in the table, so minting must be
complete first). Exit 0, or fix the printed violation and re-run.

Commit once, with a fixed scope — a framework import has no single parent feature:
```
git add .devloop/ROADMAP.md && git diff --cached --quiet || git commit -m "chore(adopt): mint planned ROADMAP rows"
```
The guard makes a no-change re-run a no-op instead of an empty-commit error. Rows are committed
**before** any per-feature seed so an interruption after this step leaves committed rows with a
missing snapshot — recoverable and visible — rather than the reverse.

## Step 6 — seed per feature

For each confirmed feature, `Write` `specs/<slug>/IMPORT.md` with a `## Source` section, per the
schema in `${CLAUDE_PLUGIN_ROOT}/skills/discuss/references/IMPORT.md`: the source reference (the
repo-root path `specs/<NNN-name>/spec.md`) followed by that spec's **whole** content, snapshotted
verbatim **inside a fenced code block** so `## Source` contains no raw `^## ` lines. Unlike a
decomposition seed's subset, one Spec Kit feature is already one devloop slice, so the whole source
belongs in the snapshot — but a Spec Kit spec carries its own `^## ` headings (`## Requirements`, …),
which unfenced would end the `## Source` section early: a boundary-following reader (spec's
re-authoring read, drive's 2a `sed` range, a later re-import's replace-in-place) would stop at the
first embedded heading, silently truncating the source. The fence keeps all of them correct. Write
only `## Source` — never `## AC mapping`; spec writes that later when the slug is driven.

Commit each feature's seed independently, scoped to the slug:
```
git add specs/<slug>/IMPORT.md && git diff --cached --quiet || git commit -m "chore(<slug>): import snapshot"
```

## Step 7 — stop at scaffold

Return the story-set summary to the caller: each slug, its goal, its `planned` status, and
confirmation its `## Source` seed was written, plus any skipped timestamp-mode dirs from step 2.
**Never** run plan, implement, or verify for any feature, and **never** invoke drive — a scaffolded
feature becomes drive-ready only when the user later runs `/devloop:drive <slug>` themselves, at
which point spec's existing `planned` → `active` flip and IMPORT.md re-authoring take over (built
machinery; nothing new here). The Spec Kit originals are never modified or deleted.

## Non-idempotency

This skill has **no `.done` marker** — it is a one-shot attended scaffolder, not a resumable stage.
It is *more* re-run-safe than `decompose`: its slug rule is a deterministic strip rather than
judgment, so a re-run derives the same slug and step 3's collision-flag surfaces the already-imported
feature (attended-visible, not a silent double-import). But the commit-guard idiom only makes a
byte-identical re-run a no-op; a user editing a Spec Kit source between runs is hand-resumable, not
claimed idempotent.

**Partial-seed window (inherited from `decompose`).** Step 5 commits all N `planned` rows before
step 6's per-feature seeds. A failure at feature K therefore leaves rows minted but seeds only for
`1..K-1`. A re-run reconciles it: step 3 flags `K..N` as vs-pre-existing-row collisions. The residual
risk mirrors `decompose`'s documented orphan case: if the user *drives* a seedless `planned` row before
re-running, spec finds no `## Source` and re-authors from scratch, silently losing the import intent.
Rows-before-seeds ordering keeps any partial state user-visible and hand-resumable.
