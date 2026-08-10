---
name: spec
description: This skill should be used when the user wants to turn a feature idea into a specification with acceptance criteria in a devloop project — when they say "spec this", "write a spec", "define acceptance criteria", "what does done mean for X", or before planning or implementing any non-trivial feature. Produces a durable specs/<slug>/SPEC.md contract whose every criterion is mechanically checkable.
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

# spec — write the feature contract

Turn a feature into a **contract**: a `SPEC.md` whose every acceptance criterion is *falsifiable*.
Downstream stages (plan, implement, verify) are graded against this file, and an autonomous verifier
later checks each criterion **by its check-method** — running a test, confirming an artifact exists,
confirming a wiring link holds, or flagging a named `manual` hole. So a criterion must be falsifiable;
one that genuinely can't be mechanically checked is tagged `manual` (a named hole), never left vague.
This is the convergent stage: narrow the feature down to what "done" provably means.

## Inputs

The feature name is `$ARGUMENTS` (slash-invoked) or inferred from the conversation / asked when empty
(model-invoked). Slugify it (lowercase, hyphens) → `<slug>` — never `active`, `heal-active`,
`stage-active`, or `kill` (reserved machine-state slugs); a collision suffixes `-feature`.

**Resolve the feature root.** Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/feature-root.mjs" <slug>` once,
right after slugifying: its printed stdout is `<FR>`, an absolute path to a registered worktree; empty
output means the feature is in-tree (`<FR>` = the repo root — today's paths, unqualified); exit code 2
means the directory exists but isn't a registered worktree — stop and surface `feature-root.mjs`'s own
message rather than guessing a root. Every `specs/<slug>/…`, `.devloop/ROADMAP.md`, and
`.devloop/CONSTITUTION.md` path below is `<FR>/…` when FR resolved to a worktree; `commit-if-staged`
calls additionally gain `--root <FR>` (its own `--path` stays relative, as today) — both are omitted
entirely when FR is empty. `.devloop/state/` reads are never FR-seated; they
stay at the repo root regardless.

Then gather the bounded working set — read
only what informs this feature, never the whole project:

- `<FR>/specs/<slug>/INTENT.md` and `<FR>/specs/<slug>/RESEARCH.md` if present (from earlier stages) — they
  carry the goal, open questions, and findings to formalize.
- `<FR>/specs/<slug>/IMPORT.md` if present (an imported or decomposed feature) — its
  `## Source` section is the foreign spec's evidence to re-author from (never copy) into this SPEC's
  acceptance criteria; see step 2's import re-authoring rule. Its `## AC mapping` table is this
  skill's own Output write, not an input — **except on a re-spec**, where the *pre-replacement*
  mapping is read as provenance (which existing `AC-N` came from which source ordinal) before Output
  overwrites it; see step 2's re-import re-authoring rule.
- `<FR>/specs/<slug>/ASSUMPTIONS.md` if present — defaults already chosen (autonomous discuss, or the
  triage record-as-assumption filter). **Treat each entry as given**: formalize it into the SPEC;
  never re-ask the user what an `A<N>` already decided (re-asking defeats autonomous mode — ship
  surfaces the whole file for human confirmation later). A not-required / out-of-scope assumption
  formalizes as a `## Out of scope` line, never an `AC-N`.
- `<FR>/.devloop/CONSTITUTION.md` if present — the project's thin conventions doc to respect while specifying.
- `<FR>/.devloop/ROADMAP.md` if present — find this feature's row for its declared **Boundary** (scope edges) and
  **depends[]** (upstream features whose SPECs constrain this one). Row exists → treat these as
  given, ask the user only to fill what the roadmap leaves open. If the row's `status` is `planned`
  (the first drive of a slice earlier carved out by decomposition or import), this is the
  **planned→active** transition: Edit only the `status` cell to `active` (Read the file, Edit only
  the cell — never regenerate the table, mirroring ship's flip in `skills/ship/SKILL.md`),
  preserving `goal`/`risk`/`depends`/`Boundary` as-is — never re-mint (a re-mint would duplicate the
  slug; roadmap-lint rejects that). If `status` is already `active` or `shipped`, leave it
  unchanged — the flip is conditional on `planned` only, so a re-driven `shipped` row (a revision
  cycle) is never reset. Row absent → **mint** it per
  `${CLAUDE_PLUGIN_ROOT}/skills/init/references/ROADMAP.md`: `slug` from this feature, `status=active`,
  `goal` = the SPEC Goal one-liner (Process step 1 — so the row is written and committed in Output,
  after the Goal is established, not during input gathering), `risk` = author judgment (low/med/high), `depends`
  from INTENT/known rows (`[]` default), `Boundary` = the same user/INTENT ask that exists today — now
  recorded durably instead of asked-and-discarded. A later **revision** that changes Goal or Boundary
  updates the row via the same write path. `<FR>/.devloop/ROADMAP.md` absent (standalone spec on an un-inited repo) →
  today's behavior, ask for the boundary — spec never creates the file; init is the only file creator,
  spec only appends/updates rows.
- `<FR>/specs/<slug>/SPEC.md` if it already exists — never silently overwrite a contract. Ask whether to
  **revise or replace** only while no downstream consumer exists (no `<FR>/specs/<slug>/PLAN.md` and no
  implementation commits for the slug). Once downstream artifacts trace to `AC-N`s, **revise — never
  replace** (replace orphans the trace matrix + the TDD commit history). Under a re-gate the downstream
  exists by definition → always revise; see the revision note in the Process below.

## Process

1. **Establish goal and boundaries.** From INTENT + RESEARCH + ASSUMPTIONS + ROADMAP (or by
   asking), pin down: the goal in
   1–2 sentences, what is **in scope** vs explicitly **out of scope**, and hard constraints (perf,
   compat, security, deadlines). Batch questions — do not interrogate one field at a time. When the feature
   admits more than one reasonable interpretation, surface the alternatives and let the user choose —
   never silently pick one and bury the assumption.

   When `INTENT.md` has a `## Decisions` section, carry each settled decision into the SPEC where it
   binds — usually a `## Constraints` line or an in/out-of-scope line, sometimes an AC — **citing its
   `D<N>` token**, e.g. `- exports run async, never inline (D1)`. The `stage=plan` D-join byte-checks
   this carry at plan exit (a decision reflected only in PLAN also satisfies it, but SPEC is the
   natural home — it's the durable contract).

2. **Draft criteria in EARS + a check-method tag.** Phrase each requirement in EARS — the constrained,
   testable shapes (WHEN / WHILE / IF / ubiquitous / WHERE) enumerated in the EARS quick reference of
   `${CLAUDE_PLUGIN_ROOT}/skills/spec/references/SPEC.md` — and tag *how* verify confirms it: **truth** (run a
   command/test), **artifact** (a file/output that must exist with real content), **link** (a
   connection that must hold, e.g. a route calls a function), **manual** (not mechanically checkable).

   Reject vague criteria ("should be fast", "user-friendly"). When the user gives one, ask the
   follow-up that converts it to a tagged EARS statement ("fast = WHEN load hits 100 rps THE SYSTEM
   SHALL keep p95 < 200ms" → `truth`). Two or three rounds of this is normal.

   When an AC's trigger or response still admits more than one reading ("reject invalid
   date" — `2026-02-30`? empty?), anchor it with an indented, **unbolded** `e.g.` sub-line
   under the AC bullet: concrete input → concrete observable outcome. The example is
   illustrative, not normative — the EARS statement stays the contract; the example is the
   first test case the implementer writes.

   **Import re-authoring.** When `IMPORT.md` exists (an imported or decomposed feature), its `## Source` section is
   evidence, never already-formed criteria: re-author each source AC into a falsifiable EARS
   statement with a real check-tag, in devloop's own words — never byte-copy a source AC's sentence
   into an `AC-N`. When the seed's `## Source` reference line carries a `source ACs:` roster, that
   roster is the source-AC set for re-authoring, the `## AC mapping` rows, and the re-import
   withdrawal sweep below; numbered content outside it is context. A source AC that maps cleanly becomes one devloop `AC-N` tagged **covered**. One
   whose re-authoring only carries *part* of the source AC is **narrowed** — record why the dropped
   remainder was cut under `## Out of scope` **with that reason** (same named-never-silent discipline
   as the completeness sweep below), and mark its `## AC mapping` row `narrowed`. Spec does **not**
   itself prompt to confirm the narrowing — under drive it can't (headless); the recorded row + drive's
   import gate (drive step 2a) are the single surfacing path, so the divergence reaches a human before
   plan without a double prompt. One that references a system absent from this repo is
   **out-of-repo** — record it under `## Out of scope` with that reason too, rather than authoring an
   unfalsifiable `AC-N` for a system this repo can't check; no devloop `AC-N` is minted for it, and its `## AC mapping` row carries `(none)` in the
   devloop-AC slot (`- **(none) ← <source-ordinal>:** out-of-repo`). Track
   each source AC's resulting devloop `AC-N` (or out-of-scope placement) and coverage state as you go
   — Output writes them into IMPORT.md's `## AC mapping` table, one row per source AC, none silently
   dropped. This shares the bug lane's not-a-verbatim-copy principle below but is not identical: the
   bug lane inverts one AC into its fix, this translates N product-scoped source ACs into devloop's
   falsifiable form.

   **Re-import re-authoring** (a re-spec over an existing `SPEC.md`, after discuss overwrote
   `## Source`). **Read the existing `## AC mapping` first** — before Output replaces it: that
   pre-replacement table is the only surviving link from this SPEC's `AC-N`s to the source ordinals
   they were authored from (the prior snapshot is overwritten; git history is the only other record).
   Then re-author the revised source under the **Revision rules** (step 3): amend a still-present
   source AC's devloop `AC-N` in place under its stable ID — PLAN `covers=` and the TDD commit
   history hang on those IDs — and mint a criterion new to the revised source at the next free
   `AC-N`; never a cold re-mint. **Withdrawal sweep:** any existing devloop `AC-N` whose source
   ordinal (per that pre-replacement mapping) no longer appears in the revised `## Source` is
   **withdrawn** to `## Out of scope` with the reason *"source AC removed in re-import"* — the
   withdrawal is its record, since the new `## AC mapping` covers exactly the revised source's ACs
   and a removed ordinal has no row.

   On **first** authoring (or a contract **Replace**) of a SPEC whose INTENT carries an
   `## Assessment`, author a **single `AC-1`** in EARS stating the **corrected** behavior under the
   reproduction conditions — the *Unwanted behavior* shape `IF <repro condition> THEN THE SYSTEM
   SHALL <correct response>` (see `skills/spec/references/SPEC.md` Unwanted-behavior shape) — tagged
   **`truth`**. A bug `AC-1` is ambiguous by construction (the EARS sentence names the fault condition
   but not the triggering input or the observable that proves the fix), so it takes the contract's
   `e.g.` sub-line: a concrete repro input → expected observable outcome. Everything else the report
   mentions or the completeness sweep surfaces goes under `## Out of scope` **with its one-line
   reason**; `## In scope` states the single fix. A later **revision** (including a re-gate re-spec)
   follows the normal Revision rules — amend `AC-1` in place, or add `AC-2+` when a re-gate genuinely
   widens the bug.

   **`AC-1` states the fix, never the bug.** EARS' `SHALL` is the *required* response, so stating the
   reproduction itself ("WHEN `<repro>` THE SYSTEM SHALL `<crash>`") would make the crash the
   contract: the `[tdd]` task's RED test would assert the buggy behavior, GREEN would be reached by
   *keeping* the bug, and the real fix would trip verify's gating `contradicts` class
   (`agents/verifier.md`) for violating its own SPEC. Stating the corrected behavior instead is
   what makes RED-then-GREEN track the fix.

   The **single-`AC-1`** rule above (not this fix-not-bug phrasing rule, which binds always) is scoped
   to **first authoring and Replace only** — never a revision — so it cannot forbid the amend-in-place
   or `AC-2+` add that a `spec-invalidating` re-gate legitimately needs; a timeless reading would still
   apply on a re-gate re-spec (discuss's re-entry *replaces* the Assessment, not removes it) and
   wrongly block the widening.

3. **Assign a stable criterion ID** to each (`AC-1`, `AC-2`, …). Plan, implement, and verify
   reference these IDs to build the trace matrix (criterion ↔ test). Never reuse or renumber an ID
   once assigned.

   **Revising an existing SPEC** follows the Revision rules in the SPEC contract
   (`${CLAUDE_PLUGIN_ROOT}/skills/spec/references/SPEC.md`):
   - **amend** — in place under the stable `AC-N` (new text, same ID, plus an unbolded `(amended: …)` sub-line).
   - **add** — at the next free `AC-N` **above the highest ever used** — a whole-file scan that counts `(was AC-N)` notes too.
   - **withdraw** — relocate the criterion out of `## Acceptance criteria` to `## Out of scope` as an
     unbolded `- (was AC-N) <what + why withdrawn>` note (the ID stays in-file so it can never be reused).
   - **re-admit** — an `## Out of scope` line is removed only by minting a **new** `AC-N` covering
     what it excluded, with an unbolded `(readmits: …)` sub-line; a withdrawn ID is never reused
     for the readmission.

   That SPEC contract is the source of truth — on any divergence it wins.

   **Dispatched with adopted completeness findings** (drive's `target=spec` adoption sub-flow, step 2b):
   each finding is an **add** at the next free `AC-N` — never Replace — skipping the
   revise-vs-replace prompt for this dispatch.

4. **Completeness sweep — hunt what the feature implies but the criteria don't state.** The step-5
   self-check form-checks each criterion but cannot catch a *missing* one, so before it, ask
   adversarially: *"what does this feature imply that isn't written yet?"* Walk a small, **relevance-gated** taxonomy so
   it's a checklist, not a vibe (LLMs under-ask) — surface only what the feature's nature actually
   implies; never manufacture criteria a feature doesn't:
   - **error / failure paths** — the operation failing, timing out, or hitting a downstream error.
   - **edge & boundary inputs** — empty, missing, oversize, malformed, duplicate.
   - **trust boundaries / secrets / injection** — untrusted input, authz, secret handling.
   - **concurrency & idempotency** — races, retries, double-submits (only when the feature is stateful).

   Each surfaced item becomes **either** a new tagged EARS `AC-N` **or** an explicit *out-of-scope* /
   `manual` note with a reason — **named, never silently dropped** (the completeness counterpart to the
   vague-criteria rejection above, which polices only form). An item already recorded as a
   not-required ASSUMPTIONS entry is already-named — record it under `## Out of scope`, never mint
   an `AC-N` for it in this pass.
   <!-- Reconciled with the triage coverage taxonomy: these four axes are the finer-grained *completeness* hunt inside what triage covers coarsely as edge/failure + constraints *uncertainty*. Spec keeps this sweep as the convergent last-check — triage asks "is this area unclear?", spec asks "is every implied criterion written?" — different questions, deliberately both kept. -->

5. **Self-check before writing.** Confirm every criterion has an EARS form, a check-method tag, and an
   ID, and that the completeness sweep ran. If one genuinely cannot be mechanically checked (e.g.
   subjective visual polish), tag it `manual` and note why — a **named hole**, never a silent one.

## Output

Write `<FR>/specs/<slug>/SPEC.md` in the exact schema and pass its Definition of Done — both defined in
`${CLAUDE_PLUGIN_ROOT}/skills/spec/references/SPEC.md`. That file is the single source of
truth for the format; follow it rather than improvising sections.

Keep it lean — a spec is a contract, not an essay. Every line must be something a verifier or
planner will act on. Keep the `**AC-N** [tag]:` bullet format exact: downstream stages parse it
mechanically to build the criterion ↔ test trace matrix.

**Self-check after writing** — when `<FR>/specs/<slug>/INTENT.md` exists, run
`node ${CLAUDE_PLUGIN_ROOT}/scripts/intent-lint.mjs <FR>/specs/<slug>/INTENT.md stage=spec` — exit 0,
or fix the printed violations and re-run. This is the mechanical half of the DoD's terminal
Q-join: an INTENT question resolved nowhere (no Answer, no RESEARCH Finding, no ASSUMPTIONS
entry) must be carried into this SPEC as a `[NEEDS CLARIFICATION: … (Q<N>)]` entry or a `manual`
AC citing its `Q<N>`. No INTENT.md → skip the command (nothing to join).

**After any ROADMAP mint or update**, run
`node ${CLAUDE_PLUGIN_ROOT}/scripts/roadmap-lint.mjs <FR>/.devloop/ROADMAP.md` — exit 0, or fix the printed
violation and re-run. Then commit the row, scoped (`--root <FR>` omitted when FR is empty):
```
node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path .devloop/ROADMAP.md -m "chore(<slug>): mint/update ROADMAP row" --root <FR>
```
Exit 0 covers both committed and nothing-to-commit (e.g. a re-gate re-spec with unchanged
Goal/Boundary) — a no-op instead of an empty-commit error (drive's artifact-commit idiom); nonzero =
real git failure, stop and surface it. This is the **ROADMAP
commit-ownership invariant**: whoever mutates the row commits it immediately — an uncommitted
tracked-file mutation is not doctor machine-noise the way an untracked `.done` marker is, and
would otherwise wedge an unattended resume. Standalone (no driver): interactive by definition, so
ask before this commit; declined → report the uncommitted mutation and leave it to the user.

**When `<FR>/specs/<slug>/IMPORT.md` exists**, write its `## AC mapping` section at this same exit point — one row per
source AC, in the pinned cross-builder form (drive's safety gate section-matches it, so match this
exactly):
for a `covered`/`narrowed` row `- **AC-<devloop-n> ← <source-ordinal>:** <state>` (LHS is the
covering devloop AC's number); for an `out-of-repo` row `- **(none) ← <source-ordinal>:** out-of-repo`
(no devloop AC minted, LHS is the literal `(none)`) — `<state>` per the coverage step 2 tracked. **On a re-spec** (a `## AC mapping` already exists after
a re-import), **replace that section in place** — `IMPORT.md` carries exactly one `## AC mapping`;
appending a second heading leaves the stale prior mapping ahead of it, and drive's 2a section-match
reads from the first heading to the next `## ` boundary, silently hiding a narrowed row behind a stale
`covered` one. Every source AC gets a row, including one withdrawn to
`## Out of scope` — never a silent drop, that silent drop is exactly the safety gap drive's gate exists
to catch. Commit it immediately, the same commit-ownership invariant as the ROADMAP row above
(IMPORT.md is DURABLE — tracked and retained regardless of the process-docs retention policy drive
checks at ship-side commit; `--root <FR>` omitted when FR is empty):
```
node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path specs/<slug>/IMPORT.md -m "docs(<slug>): AC mapping" --root <FR>
```
Exit 0 covers both committed and nothing-to-commit; nonzero = real git failure, stop and surface it.

## Handoff

State the next step: `/devloop:plan <feature-name>` (or continue via the driver). The criterion IDs
are the anchor the plan maps tasks and tests to. Standalone only (skip under the driver): tell the
user to run `/clear` (or start a new session) for fresh context before running plan.
