---
name: decompose
description: This skill should be used to decompose a completed feature specification into implementation-ready delivery stories, each scoped to a single engineer and a single repository — when the user says "decompose this spec", "split this feature into delivery stories", "break this into per-repo slices", or hands over a feature spec for decomposition. Reads the source (a path or inline content), proposes slices along the single-engineer/single-repo axis, and scaffolds a `planned` ROADMAP row plus a per-slice source snapshot for each; stops at scaffold and returns the story set — the user drives each story afterwards.
argument-hint: "<feature-name>"
allowed-tools:
  - Read
  - Write
  - Edit
  - Glob
  - Grep
  - Bash
  - PowerShell
  - AskUserQuestion
---

# decompose — split a feature spec into drive-ready slices

A standalone, drive-free scaffolder. It unwraps a decomposition handoff, proposes a multi-slice
split, mints a `planned` ROADMAP row and a per-slice source seed for each confirmed slice, then
**stops at scaffold** — it never runs plan/implement/verify and never invokes drive. The user drives
each scaffolded slug afterwards, at which point spec flips its row `planned` → `active` and re-authors
from the seeded source.

## Inputs

- `$ARGUMENTS` — the parent **feature name**, used as `<feature>` in the batch-commit scope in step 3.
  Each derived slice gets its own `<slug>`.
- **The decomposition handoff** — the feature-spec source, arriving either as a path or as inline
  content in the invocation; step 1 resolves it.
- `.devloop/ROADMAP.md` — **required** (this skill mints rows into it). Absent → the repo is not
  devloop-initialized: **stop and report "run `/devloop:init` first"**. This is a leaf skill; it must
  never create the `init`-owned file (init is the sole ROADMAP file-creator).

## Step 1 — resolve the source

The handoff is a path or inline content. A handed path → `Read` it. No accessible path → use the
inline content from the handoff (this is the value over a `--from` import: it accepts a payload with
no file on disk, e.g. authored in another session).

**Degrade.** If the source doesn't parse as a recognized spec format — no In-Scope/Out-of-Scope list,
no acceptance criteria, no structure to partition — do not split and do not seed an IMPORT.md. Report
"not a decomposable spec — treat as a single feature and run `/devloop:drive <feature>` with the
content as prose" and stop.

## Step 2 — propose the split

Partition the source along the **single-engineer / single-repo axis** — every slice's contract is
that one engineer can own it end-to-end in one repository. Use the source's In-Scope list as the
primary seed, not the strict unit: a bullet that spans repos splits further; sibling bullets confined
to one repo may merge into one slice. A source with no meaningful decomposition proposes exactly one
slice — that is allowed, and is functionally the same end-state as a `--from` import.

For each candidate slice:
- Derive a slug (lowercase, hyphens — discuss's slugify shape) — never `active`, `heal-active`,
  `stage-active`, or `kill` (reserved machine-state slugs); a collision suffixes `-feature`.
- Read `.devloop/ROADMAP.md`'s existing slugs **and `Glob` the existing `specs/*/` and
  `.devloop/worktrees/*/specs/*/` directories** — flag any
  collision: sibling-vs-sibling, against a pre-existing row, or against an on-disk feature dir (either
  root — a driven-but-unshipped feature's `specs/<slug>/` has already migrated into its worktree, so
  the main-root glob alone would miss it; a stray unregistered worktree dir false-positiving a
  collision is the safe direction, no registration check needed). A
  discussed-but-unspecced feature has `specs/<slug>/` but no row yet (spec mints the row), so a
  row-only scan would seed a foreign `## Source` into a live feature — and a wholesale `Write` there
  clobbers a discuss-written `## Source` or a spec-written `## AC mapping`.
- Resolve a confirmed collision with a suffixed slug (`user-auth-2`) or an attended rename — **never**
  mint a second row for an existing slug (roadmap-lint rejects the duplicate) and never reuse the
  colliding name (same disambiguation rule as the sibling `adopt` skill).
- Propose inter-sibling `depends[]` where one slice's scope genuinely depends on another's.

**Coverage floor.** Every source AC must map into exactly one proposed slice — the single-engineer /
single-repo axis bounds a slice from above, this bounds the set from below. A dropped AC is
undetectable downstream (spec maps only what it was seeded, so drive's 2a gate stays green over the
hole). An AC that fits no slice is a **partition error**: rework the proposal, never drop it. Validate
this **before** the split is confirmed below — once step 3 commits the rows there is no re-split.

Present the proposal via `AskUserQuestion` (recommendation-first): the split, each slug, any flagged
collision, any uncovered AC, and proposed `depends[]`. The user confirms, adjusts, or collapses it to
1:1.

**Degrade (AskUserQuestion unavailable — a headless/autonomous caller).** Branch on the *computed*
split, not a fixed default:
- Computed **1:1**, no flagged collision, *and* full AC coverage → proceed (nothing to confirm; a
  single slice is the same end-state as a `--from` import, which already proceeds headless).
- Computed **N>1**, **or any flagged collision**, **or any source AC covered by no slice** →
  **STOP-and-surface**: write nothing (no ROADMAP row, no IMPORT.md), report "an N-way decomposition
  needs attended confirmation — re-run interactively" (or, for a collision, the colliding slug and
  where it collides; for a partition error, the uncovered AC), and stop. Never silently commit an
  unconfirmed multi-slice split, never collapse a genuine multi-repo source into one axis-violating
  slice, and never resolve a collision or a partition error unattended — resolution exists only in
  the attended arm above.

## Step 3 — mint all rows, lint once, commit — before seeding

Mint all N confirmed slices' ROADMAP rows in **one edit pass**, before writing any per-slice seed.
Per row, per the schema in `${CLAUDE_PLUGIN_ROOT}/skills/init/references/ROADMAP.md`:
- `status = planned`
- `goal` and `Boundary` derived from that slice's In-Scope content (there is no SPEC yet at scaffold
  time, so these come from the source, not a SPEC Goal)
- `risk` = author judgment (low/med/high)
- `depends` = the confirmed inter-sibling set (`[]` if none)

Row form is EXACTLY the six-column schema:
`| <slug> | planned | <goal> | <risk> | [<dep>, ...] | <boundary> |`

Then run `node ${CLAUDE_PLUGIN_ROOT}/scripts/roadmap-lint.mjs .devloop/ROADMAP.md` **once**, with every
sibling row present (lint rule 3 resolves `depends[]` against every row in the table, so minting
must be complete first). Exit 0, or fix the printed violation and re-run.

Commit once, scoped to the feature (not per-slug — this is a single batch commit):
```
node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path .devloop/ROADMAP.md -m "chore(<feature>): mint planned ROADMAP rows"
```
Exit 0 covers both committed and nothing-to-commit; nonzero = real git failure, stop and surface it. Rows are committed
**before** any per-slice seed so an interruption after this step leaves committed rows with a missing
snapshot — recoverable and visible — rather than the reverse.

## Step 4 — seed per slice

For each confirmed slice, Write `specs/<slug>/IMPORT.md` with a `## Source` section, per the schema
in `${CLAUDE_PLUGIN_ROOT}/skills/discuss/references/IMPORT.md`: the source reference (the handed
path, or an inline-content marker when there was none) followed by that slice's **subset** of the
source content, snapshotted **inside a fenced code block** so `## Source` contains no raw `^## `
lines (an unfenced source heading ends the section early and silently truncates it for every
boundary-following reader — spec's re-authoring read, drive's 2a section-match range, a later re-import's
replace-in-place). The subset is its own In-Scope portion and the acceptance criteria that belong to
it — exactly the ACs assigned to that slice in the confirmed step-2 partition — never the whole
source. An over-broad seed produces over-broad acceptance criteria when that slice is later driven;
each sibling's snapshot must be its own bounded evidence, not a copy of the parent.

Commit each slice's seed independently, scoped to the slug:
```
node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path specs/<slug>/IMPORT.md -m "chore(<slug>): import snapshot"
```
Exit 0 covers both committed and nothing-to-commit; nonzero = real git failure, stop and surface it.

## Step 5 — stop at scaffold

Return the story-set summary to the caller: each slug, its goal, its `planned` status, and
confirmation its `## Source` seed was written. **Never** run plan, implement, or verify for any
slice, and **never** invoke drive — a scaffolded slice becomes drive-ready only when the user later
runs `/devloop:drive <slug>` themselves, at which point spec's existing `planned` → `active` flip and
IMPORT.md re-authoring take over (built machinery; nothing new here).

## Non-idempotency

This skill has **no `.done` marker** — it is a one-shot attended scaffolder, not a resumable stage.
The commit-guard idiom above only makes a *byte-identical* re-run a no-op. Slug derivation and the
per-slice subset are model judgment, so an interrupted-then-re-run invocation can produce different
slugs and orphan the first run's committed rows or snapshots. This is not claimed as idempotent. The
mitigation is the attended surface (step 2's confirmation) plus the rows-before-seeds ordering
(step 3 before step 4), which leave any partial state user-visible and hand-resumable — a human can
read which rows and seeds committed and finish or redo the rest by hand.
