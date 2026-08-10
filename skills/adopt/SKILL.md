---
name: adopt
description: This skill should be used to import feature specs already authored in a prior spec-driven framework into devloop — GitHub Spec Kit (including its `--timestamp` layout) or GSD-Core — when the user says "import my spec kit specs", "adopt existing framework specs", "bring my .specify specs into devloop", "import my GSD project", "migrate my GSD roadmap", or the repo carries a `.specify/` marker or a `.planning/ROADMAP.md` with a parseable phase roster (GSD-Core). Detects the marker, enumerates its per-feature specs or roster phases, and — attended — mints a `planned` ROADMAP row plus an IMPORT.md `## Source` seed per feature/phase, then optionally seeds declared principles from the framework's constitution/constraints doc (attended), then stops at scaffold; the user drives each seeded slug afterward through the normal pipeline. The prior framework's originals are never touched.
argument-hint: ""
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

# adopt — import a prior framework's feature specs into devloop

A standalone, drive-free scaffolder. It detects a supported prior-framework marker, enumerates the
framework's per-feature specs (Spec Kit) or roster phases (GSD-Core), and — attended — mints a
`planned` ROADMAP row plus a per-feature `IMPORT.md ## Source` seed for each confirmed feature, then
**stops at scaffold** — it never runs plan/implement/verify and never invokes drive. The user drives
each scaffolded slug afterward, at which point spec flips its row `planned` → `active` and re-authors
from the seeded source.

## Inputs

- No argument — `adopt` autodetects the marker and enumerates candidates itself; there is nothing for
  the invoker to supply (hence the empty argument-hint). Mode is not arg-selected: like `decompose`, the
  headless degrade keys on `AskUserQuestion` availability, not on an `auto` token.
- `.devloop/ROADMAP.md` — **required** (this skill mints rows into it). Absent → the repo is not
  devloop-initialized: **stop and report "run `/devloop:init` first"**. This is a leaf skill; it must
  never create the `init`-owned file (init is the sole ROADMAP file-creator).

## Step 1 — detect

`Glob`/`Read` repo root for the markers below.

| Marker (normative) | Framework | Arm |
|---|---|---|
| `.specify/` | Spec Kit | existing steps 2–3 |
| `.planning/ROADMAP.md` with a parseable `## Phases` roster (regex in Step 2's GSD arm) | GSD-Core | GSD rules (Step 2 GSD arm onward) |

<!-- DEFERRED(Phase 6): third arm — code-modernization plugin discovery artifacts (analysis/<system>/BUSINESS_RULES.md rule cards + Modernization Brief phases) → planned rows + IMPORT seeds; same shape as the two arms above. -->

Neither marker → report "no supported prior-framework marker found" and stop (a false negative costs
nothing). `.planning/` present but its `ROADMAP.md` is absent, or `ROADMAP.md` present but its
`## Phases` section carries no line matching the roster regex → report "`.planning/` found but no GSD
roster" and stop — a hard stop, never a silent fallback to the Spec Kit arm. `.planning/STATE.md`'s
`gsd_state_version` field, when present, is an advisory corroborant only — never itself a detection
gate (GSD-Core need not still be installed for its output files to be importable).

**Both markers present** → attended: ask the user which framework to import (never both in one run);
headless: stop-and-surface — report both markers found and that attended confirmation is needed.

`.devloop/ROADMAP.md` absent → stop per Inputs above.

## Step 2 — enumerate (Spec Kit arm)

`Glob` repo-root `specs/*/spec.md` **and `.devloop/worktrees/*/specs/*/spec.md`** and keep only dirs
whose name matches `^\d{3,}-` (Spec Kit's
zero-padded ≥3-digit sequential feature dirs) or `^\d{8}-\d{6}-` (Spec Kit's opt-in `--timestamp`
layout — first-class since this slice, no longer skipped; see Step 3's strip rule).

**Own-outputs guard (case-independent — do NOT rely on `spec.md` vs `SPEC.md` case; they are the
same file on a case-insensitive filesystem).** Exclude any candidate dir that already contains a
devloop artifact whose name doesn't collide case-insensitively with a Spec Kit file: `IMPORT.md`,
`INTENT.md`, or `ASSUMPTIONS.md`. A genuine Spec Kit dir never carries these; a
coincidentally digit-prefixed devloop feature (e.g. `404-page`) does — including one currently
driven-but-unshipped, whose own outputs live under its worktree rather than main-root, which is what
the worktree half of the Glob above surfaces. The `.specify/` gate (step 1)
plus this artifact-exclusion is what prevents re-detecting devloop's own outputs — never filename case
alone. (Re-run/double-import of an *already-adopted* feature is caught separately by step 3's
collision-flag and identity reconciliation.)

Zero candidates remaining → report "Spec Kit detected but no importable feature specs" and stop.

## Step 2 (GSD arm) — enumerate from the roster only

Read `.planning/ROADMAP.md` and match its `## Phases` section against the pinned roster-line regex —
no leading whitespace, `<N>` an integer or a decimal insertion:

```
^- \[[ xX]\] \*\*Phase [0-9.]+: <title>\*\*
```

A decimal member (`Phase 2.1: ...`, GSD-Core's convention for an urgent phase slotted between two
integers) is an ordinary candidate, same treatment as any integer phase. Classify each match `[ ]`
pending vs `[x]` built from its checkbox — **completion is checkbox-derived from the roster alone;
`.planning/phases/` (or any other) directory is never read as evidence**, and never enumerated
directly.

For each candidate, extract its `### Phase <N>: <title>` detail block **section-agnostically**: the
block starts at that heading and runs to **the next `^#{1,3} ` heading or EOF** — never a
next-`### Phase`-only terminator, which would swallow a following non-phase section (e.g. a progress
table, or `## Backlog`) into the prior phase's block. GSD-Core's detail blocks are not confined to one
section — they may sit under `## Phase Details`, `## Progress`, or any other heading — so extraction
must scan the whole file for `### Phase <N>:` headings, not one designated section. **`## Backlog`
ranges are excluded** even when they contain `### Phase 999.x`-style blocks — those are backlog
spikes, not roster members.

A roster member with **no** detail block anywhere in the file → **skipped-with-note** (listed as
skipped, never offered). Also excluded and noted, distinctly from skipped roster members: any
`## Backlog` content, v2-only requirements, and non-roster prose dirs like `quick/`, `research/`,
`debug/` — none of these are ever enumerated as candidates.

Zero candidates remaining (after skips/exclusions) → report "GSD detected but no importable phases"
and stop.

## Step 3 — derive slugs, flag collisions

**Spec Kit arm.** Strip the **full leading numeric prefix** — `\d{3,}-` or `\d{8}-\d{6}-` — from each
candidate dir name to get the devloop slug (`003-user-auth` → `user-auth`; `20260101-120000-foo` →
`foo`, not `120000-foo`) — never `active`, `heal-active`, `stage-active`, or `kill` (reserved machine-state
slugs); a collision suffixes `-feature`.

**GSD arm.** Slugify the roster title with this pinned normalization: lowercase; `&` → `and`; every
other non-alphanumeric run (ASCII; apostrophes included) → a single hyphen; trim leading/trailing
hyphens. E.g. `"Zero-Token Classification & Routing"` → `zero-token-classification-and-routing`. Same
reserved-slug and collision-suffix rules as the Spec Kit arm.

Present the full `<source> → <slug>` mapping (dir name for Spec Kit, `Phase <N>: <title>` for GSD).
Flag sibling-vs-sibling collisions, collisions against a pre-existing ROADMAP row, **and collisions
against an existing `specs/<slug>/` directory on disk** (`Glob` both `specs/<slug>/` **and**
`.devloop/worktrees/<slug>/specs/<slug>/` — a driven-but-unshipped feature's own dir has already
migrated into its worktree, so the main-root Glob alone would miss it and let this step re-mint a
colliding row; a stray unregistered worktree dir false-positiving a collision is the safe direction,
no registration check needed): rows are minted by spec, so a
discussed-but-unspecced feature has a dir but no row — and a pre-existing non-prefixed foreign
`specs/<slug>/` carrying its own `spec.md` is exactly the case-insensitive clobber the disjoint-slug
rule below exists to prevent.

**Disambiguation must stay disjoint from the source dir/title.** Resolve a collision with a suffix
(`user-auth-2`) or an attended rename — **never** fall back to the prefixed Spec Kit dir name
(`003-user-auth`). That name equals the Spec Kit dir `specs/003-user-auth/` itself. Reusing it would
co-locate devloop's later artifacts (`RESEARCH.md`, `SPEC.md`, …) in the same directory tree as Spec
Kit's (`research.md`, `spec.md`, …) — a clobber on any case-insensitive filesystem, and the exact
hazard this disjoint-slug rule exists to avoid.

**Edited-source re-run reconciliation (both arms).** Step 3 additionally reconciles candidates against
existing `specs/*/IMPORT.md` **reference lines only — the scan is scoped to the line(s) between
`^## Source` and the opening fence, never the fenced snapshot** (a GSD snapshot contains `### Phase
<N>` verbatim and cross-cites other phases in prose — scanning the fence body would false-positive on
those) — by **source identity**: the GSD phase ordinal (`### Phase <N>`), or the Spec Kit source path
(`specs/<NNN-name>/spec.md`, compared repo-relative and normalized — a `--from`-typed absolute/`./`
path variant is a stated residual). A cross-writer match (a `--from`- or decompose-written seed vs an
adopt candidate) is a TRUE flag — that source is already in devloop. **An identity flag takes the SAME
headless stop-and-surface posture as a collision** (see Step 4) — it is neither a slug clash nor
both-marker ambiguity, so without this clause a headless re-run after a source edit falls through and
mints a silent second row.

A re-run of an **unedited** source derives the same slug and is caught by the collision-flag above —
attended-visible, not a silent double-import. A re-run after the source's **title or dir name changed**
is caught instead by the identity reconciliation above (the slug differs, so the collision-flag alone
would miss it). Residual (stated, accepted): a **simultaneous** edit of both title/dir-name and
ordinal/number in the same re-run escapes both checks — no fixture guards it.

## Step 4 — attended confirm

Present via `AskUserQuestion` (recommendation-first): the source→slug mapping, any flagged collisions
and identity flags (**an already-imported source is shown as such so the user can deselect it**), and
the offer to import all or a subset.

**GSD arm recommendation.** Offer the **full roster** (pending + built) but **recommend
pending-only** as the default selection. Selecting a **built** phase carries an explicit warning:
driving an already-built phase is for **extend/revise** goals, not a fresh re-implementation — see the
built-phase note below for the real consequence.

**Headless degrade (`AskUserQuestion` unavailable).**
- **Spec Kit arm.** A genuine multi-feature import with no confirmation available
  **stops-and-surfaces** — report "N-feature import needs attended confirmation — re-run
  interactively" and write nothing (no ROADMAP row, no IMPORT.md). A lone single feature with no
  collision or identity flag may proceed headless (the same end-state as a `--from` import, which
  already proceeds headless).
- **GSD arm.** The **pending set PROCEEDS** headless — fixed by the checkbox-derived roster, not a
  headless *choice*: the stop exists where headless must *choose* the set, and the GSD arm fixes the
  headless subset to the pending roster, so derivation judgment proceeds headless the same way the
  Spec Kit 1:1 path already does. This still yields to the three-item stop list below — a flagged
  collision, both-marker ambiguity, or a source-identity flag stops-and-surfaces the same as the Spec
  Kit arm, unconditional proceeding applies only once none of those three fire.

**Three-item headless stop list (both arms)** — any of the following stops-and-surfaces, writes
nothing, and reports the offending slug/flag:
1. a flagged **collision** (Step 3),
2. **both-marker ambiguity** (Step 1 — `.specify/` and a GSD roster both present),
3. a Step 3 **identity flag** (an already-imported source).

**Driving an imported BUILT phase — the disclosed trap.** The phase's behavior already exists, so a
`tdd` task's RED test may pass immediately. The implementer requires RED to actually fail
(the implementer's RED step — the test must actually fail first) but prescribes no already-satisfied action, and the `standard` lane is
a silent exit; the real enforcement surface is **verify's 2b TDD-commit HARD-FAIL**
(the verifier's TDD-commit check, a HARD-FAIL) when no genuine RED→GREEN pair exists. Net: a built-phase
re-implementation drive ends in verify FAIL + heal churn, not silent success — hence the attended
warning above. No implementer/hook changes; this is disclosure only.

## Step 5 — mint all rows, lint once, commit — before seeding

Mint all confirmed features'/phases' ROADMAP rows in **one edit pass**, before writing any per-feature
seed. Per row, per the schema in `${CLAUDE_PLUGIN_ROOT}/skills/init/references/ROADMAP.md`:
- `status = planned` — every import mints `planned`, never `shipped`, even for a GSD phase already
  built: an adopt-minted `shipped` row would lie in-flight with nothing downstream to correct it, and
  drive's `planned` → `active` flip is the sole path spec expects. (The built-phase note in Step 4
  covers how a built import's re-drive is actually handled.)
- `goal` and `Boundary` — **Spec Kit arm** (unchanged): `goal` from that spec's title or primary user
  scenario; `Boundary` from that spec's `## Requirements` / `## Success Criteria` — Spec Kit has no
  In-Scope/Out-of-Scope section, so this is author judgment from those sections, **never left empty**
  (roadmap-lint rejects an empty Boundary). **GSD arm:** `goal` from the block's `**Goal**` field
  (tolerate both `**Goal**:` and `**Goal:**` bolding — GSD-Core's own field bolding is non-uniform);
  `Boundary` from its `**Success Criteria**` numbered list. When a block omits `**Success Criteria**`
  entirely, fall back to `**Goal**` + the block's linked `**Requirements**` bullets — **never left
  empty**.
- `risk` = author judgment (low/med/high).
- `depends` — **Spec Kit arm** (unchanged): `[]` — no inter-feature dependency is inferred at import.
  **GSD arm:** carry a `**Depends on**` edge (tolerate both `**Depends on**:` and `**Depends on:**`
  bolding) only when **both endpoints resolve to a ROADMAP row** — this batch's own minted rows or a
  pre-existing row; otherwise **drop it and note the drop** (the verbatim `## Source` block in Step 6
  still preserves the fact, so nothing is lost but the row's structured `depends[]`). Parse
  tolerantly: extract the `Phase <N>` token and ignore a trailing free-text parenthetical (`Phase 10
  (config precedence)`); a `Nothing (first phase)` value (no `Phase <N>` token) means empty depends,
  not an error.
- **Strip `|` from every composed cell** (`goal`, `Boundary`) before writing the row —
  `roadmap-lint` rejects a stray pipe loudly (it silently truncates the row for every other reader),
  so don't author one.

Row form is EXACTLY the six-column schema:
`| <slug> | planned | <goal> | <risk> | [<dep>, ...] | <boundary> |`

Then run `node ${CLAUDE_PLUGIN_ROOT}/scripts/roadmap-lint.mjs .devloop/ROADMAP.md` **once**, with every
confirmed row present (lint resolves `depends[]` against every row in the table, so minting must be
complete first). Exit 0, or fix the printed violation and re-run.

Commit once, with a fixed scope — a framework import has no single parent feature:
```
node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path .devloop/ROADMAP.md -m "chore(adopt): mint planned ROADMAP rows"
```
Exit 0 covers both committed and nothing-to-commit; nonzero = real git failure, stop and surface it. Rows are committed
**before** any per-feature seed so an interruption after this step leaves committed rows with a
missing snapshot — recoverable and visible — rather than the reverse.

## Step 6 — seed per feature (Spec Kit arm)

For each confirmed feature, `Write` `specs/<slug>/IMPORT.md` with a `## Source` section, per the
schema in `${CLAUDE_PLUGIN_ROOT}/skills/discuss/references/IMPORT.md`: the source reference (the
repo-root path `specs/<NNN-name>/spec.md`) followed by that spec's **whole** content, snapshotted
verbatim **inside a fenced code block** so `## Source` contains no raw `^## ` lines. Unlike a
decomposition seed's subset, one Spec Kit feature is already one devloop slice, so the whole source
belongs in the snapshot — but a Spec Kit spec carries its own `^## ` headings (`## Requirements`, …),
which unfenced would end the `## Source` section early: a boundary-following reader (spec's
re-authoring read, drive's 2a section-match range, a later re-import's replace-in-place) would stop at the
first embedded heading, silently truncating the source. The fence keeps all of them correct. Write
only `## Source` — never `## AC mapping`; spec writes that later when the slug is driven.

Commit each feature's seed independently, scoped to the slug:
```
node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path specs/<slug>/IMPORT.md -m "chore(<slug>): import snapshot"
```
Exit 0 covers both committed and nothing-to-commit; nonzero = real git failure, stop and surface it.

## Step 6 (GSD arm) — composed `## Source` seed

For each confirmed phase, `Write` `specs/<slug>/IMPORT.md` with a `## Source` section, per the schema
in `${CLAUDE_PLUGIN_ROOT}/skills/discuss/references/IMPORT.md`.

**Reference line** — a multi-part seed reference (the contract admits this shape): two source paths
plus the ordinal roster line, e.g.:
```
.planning/ROADMAP.md ### Phase 11
.planning/REQUIREMENTS.md
source ACs: SKIL-06, SKIL-07
```
The `source ACs:` label is normative — it is the ordinal set spec's `## AC mapping` re-authoring reads
(see `${CLAUDE_PLUGIN_ROOT}/skills/discuss/references/IMPORT.md`'s precedence rule); numbered content
elsewhere in the snapshot (e.g. a numbered Success Criteria list) is context, not additional ordinals.

**One fenced block**, with two labeled parts:
(a) the `### Phase <N>` detail block, verbatim, exactly as extracted in Step 2's GSD arm — prose
    citations of foreign requirement IDs inside it are fine, the block is context, never membership;
(b) the phase's own requirement bullets **with their indented sub-bullets**, selected by
    **bullet-start anchor** `^- \[[ xX]\] \*\*<ID>\*\*` within `## v1 Requirements` only — never a
    struck-through `## v2 Requirements` duplicate of the same ID, and never a bare prose mention of the
    ID inside another bullet's text — per the block's own `**Requirements**` list, **cross-checked
    against `REQUIREMENTS.md`'s `## Traceability` table**: on a mismatch, take the **union** of both
    sources and add a discrepancy note **both** inside the fence and in the Step 8 summary.

Write only `## Source` — never `## AC mapping`; spec writes that later when the slug is driven.

Commit per feature `chore(<slug>): import snapshot`:
```
node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path specs/<slug>/IMPORT.md -m "chore(<slug>): import snapshot"
```
Exit 0 covers both committed and nothing-to-commit; nonzero = real git failure, stop and surface it.

## Step 7 — seed constitution principles (attended)

Repo-level, run once after every confirmed feature/phase is minted and seeded (Steps 5–6) — placed
after the per-feature seeds so a failure here never strands minting. **Attended-only: headless
(`AskUserQuestion` unavailable) skips the whole step**, reporting a summary note naming the foreign
doc that would have been read (e.g. "skipped constitution seeding — `.specify/memory/constitution.md`
needs attended confirmation"). A skip, not a stop — by this point the run has already written its
ROADMAP rows and seeds; nothing here is undone.

1. **Sources (per arm) — a NEW foreign-file read**, not step 1's marker knowledge (adopt has read
   zero `PROJECT.md`/constitution bytes before this step). **Spec Kit arm:**
   `.specify/memory/constitution.md`, read whatever's there — attended review supplies the format
   tolerance. **GSD arm:** `.planning/PROJECT.md` — one-section rule: candidates are the
   `## Constraints` bullets **if that section exists**, else skip-with-note (no other section is
   scanned). Source file absent (either arm) → no per-candidate processing happens, but the
   absence is named as a skip-note in the Step 8 summary (Step 8's skip-notes), not silent.
2. **Precondition.** `.devloop/CONSTITUTION.md` must already exist — this skill never creates it
   (init-owned, same leaf rule as ROADMAP in Inputs above). Absent → skip-with-note.
3. **Re-author, never transcribe.** Recast each candidate as a one-line testable discipline per the
   CONSTITUTION DoD (`${CLAUDE_PLUGIN_ROOT}/skills/init/references/CONSTITUTION.md`). A candidate
   that's a near-duplicate of an existing principle is skipped (learn's own rule,
   `agents/learner.md:123-125`).
4. **The retention fence.** A re-authored line must not MATCH the pattern named `process-docs-keep` in
   `scripts/section-match.mjs` (the same directive check ship and drive run):
   ```
   grep -Eiq '^[[:space:]]*([0-9]+\.[[:space:]]*)?Process docs:[[:space:]]*keep[[:space:]]*$'
   ```
   A candidate that matches is flagged, not rewritten yet — the flag's resolution happens inside
   point 5's offer, not here. A near-variant source line (the grep's end-anchor means any extra
   trailing words already fail it) is re-authored as ordinary prose immediately, unflagged.
5. **Attended offer.** One `AskUserQuestion` round, confirm/edit/drop per candidate principle. A
   fence-flagged candidate (point 4) is presented as a labeled option carrying its mechanical-effect
   warning (ship stops archiving process docs) — it is rewritten to ordinary prose only if the user
   does NOT explicitly choose the literal directive. Nothing is applied unconfirmed.
6. **Apply + commit.** Snapshot-delta restore: capture `git status --porcelain --
   .devloop/CONSTITUTION.md` before editing. Append each confirmed line to the numbered list, then:
   ```
   node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path .devloop/CONSTITUTION.md -m "chore(adopt): seed constitution principles"
   ```
   Exit 0 covers both committed and nothing-to-commit; nonzero = real git failure, stop and surface it.
   On abort, `git checkout --` the file iff it was clean before editing (learn's snapshot-delta
   and abort-restore rules).
7. **Provenance = git, not file bytes.** The commit message and this skill's summary (Step 8) name
   the source doc; no in-file tags — the contract stays thin, git history is the durable record.

## Step 8 — stop at scaffold

Return the story-set summary to the caller: each slug, its goal, its `planned` status, and
confirmation its `## Source` seed was written — plus, for the GSD arm, each block-less roster member
skipped-with-note (Step 2 GSD arm) and any mismatch-union discrepancy note (Step 6 GSD arm); plus
Step 7's own outcome — the seeded-principle count, or a skip note (headless, absent source, absent
`.devloop/CONSTITUTION.md`, or no candidates survived re-authoring/near-duplicate/fence checks).
**Drive by the reported slug** — never by retyping the GSD title or the Spec Kit dir name into
`/devloop:drive`: devloop's own prose slugify sites pin no `&`/punctuation policy, so a hand-typed slug
can diverge from the one actually minted here; the slug this skill reports is the canonical name.
**Never** run plan, implement, or verify for any feature, and **never** invoke drive — a scaffolded
feature becomes drive-ready only when the user later runs `/devloop:drive <slug>` themselves, at which
point spec's existing `planned` → `active` flip and IMPORT.md re-authoring take over (built machinery;
nothing new here). The prior framework's originals (Spec Kit's `.specify/`/`specs/`, GSD's
`.planning/`) are never modified or deleted.

## Non-idempotency

This skill has **no `.done` marker** — it is a one-shot attended scaffolder, not a resumable stage.
It is *more* re-run-safe than `decompose`: both arms derive slugs deterministically (a strip for Spec
Kit, a pinned normalization for GSD) rather than by judgment, so an unedited re-run derives the same
slug and step 3's collision-flag surfaces the already-imported feature — attended-visible, not a
silent double-import. **An edited source** (a renamed Spec Kit dir, or a hand-edited GSD title/ordinal)
escapes the collision-flag (new slug, no clash) but is caught by step 3's identity reconciliation
instead — unless title and ordinal/number are edited simultaneously, a stated residual. GSD-Core's
`.planning/*.md` files are hand-editable between runs the same way a Spec Kit source is (the tool that
wrote them need not still be installed), so the commit-guard idiom only makes a byte-identical re-run
a no-op; a user editing a source between runs is hand-resumable, not claimed idempotent.

**Partial-seed window (inherited from `decompose`).** Step 5 commits all N `planned` rows before
step 6's per-feature seeds. A failure at feature K therefore leaves rows minted but seeds only for
`1..K-1`. A re-run reconciles it: step 3 flags `K..N` as vs-pre-existing-row collisions — and the
already-seeded `1..K-1` are re-flagged too, the same pre-existing-row check and identity
reconciliation catching them as already-imported, so no row in the set reads as exempt from step 3.
The residual
risk mirrors `decompose`'s documented orphan case: if the user *drives* a seedless `planned` row before
re-running, spec finds no `## Source` and re-authors from scratch, silently losing the import intent.
Rows-before-seeds ordering keeps any partial state user-visible and hand-resumable.
