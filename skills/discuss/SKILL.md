---
name: discuss
description: This skill should be used when the user wants to clarify a feature's intent before speccing it in a devloop project — when they say "discuss this feature", "clarify the requirements", "what's unclear about X", "triage this feature", or when a feature idea is too vague to spec without guessing, or when a later pipeline stage surfaces a REGATE spec-invalidating discovery that must be folded back into intent. Records the surviving questions and their answers or assumptions in specs/<slug>/INTENT.md and ASSUMPTIONS.md; an `auto` token in the invocation selects autonomous mode (reversible assumptions instead of questions).
argument-hint: "<feature-name> [auto] [--from <path>]"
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

# discuss — triage the uncertainty, then ask only what survives

The feature's front door. A cheap **triage** detects what is genuinely unclear *before* any
answering begins, emits a bounded open-questions ledger, then a single Q&A round resolves what the
user can answer. The **list is the signal, not a vibe** — LLMs under-ask, so detection walks a
fixed taxonomy adversarially instead of trusting a felt sense of clarity. When intent is already
clear, the correct output is *nothing*: the skip is the no-op that lets the pipeline enter at spec.

## Inputs

The feature name is `$ARGUMENTS` (slash-invoked) or inferred from the conversation / asked when empty
(model-invoked). Slugify it (lowercase, hyphens) → `<slug>` — never `active`, `heal-active`,
`stage-active`, or `kill` (reserved machine-state slugs); a collision suffixes `-feature`.

**Resolve the feature root.** Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/feature-root.mjs" <slug>` once,
right after slugifying: its printed stdout is `<FR>`, an absolute path to a registered worktree; empty
output means the feature is in-tree (`<FR>` = the repo root — today's paths, unqualified; this is what
resolves on a fresh drive, since discuss runs before drive's step 1 creates the worktree — no
special-casing needed, resolution alone handles it); exit code 2 means the directory exists but isn't a
registered worktree — stop and surface `feature-root.mjs`'s own message rather than guessing a root.
Every `specs/<slug>/…`, `.devloop/ROADMAP.md`, and `.devloop/CONSTITUTION.md` path below is `<FR>/…`
when FR resolved to a worktree; `commit-if-staged` calls additionally gain `--root <FR>` (its own
`--path` stays relative, as today) — both are omitted entirely when FR is empty. `.devloop/state/`
reads/writes are never FR-seated; they stay at the repo root regardless.

Gather the bounded working set —
read only what informs this feature, never the whole project:

- `<FR>/specs/<slug>/INTENT.md` if it already exists — re-invocation **enriches, never clobbers**,
  scoped to `## Questions`/`## Decisions`: re-running triage appends only NEW questions (within the
  caps), continues Q-numbering at the next free `Q<N>`, and never renumbers or rewrites existing
  entries. Three sections are the documented exceptions, each **replaced in place** on a re-run:
  `## Goal` (re-derived every time — Phase 1 step 4 below), `## Assessment` (replaced whole on
  re-assessment — step 2), and IMPORT mode's `## Source` (replaced on a re-import — Import mode
  below). `## Coverage` sits between the two postures: its six category rows are **status-refreshed
  in place** each triage run (one row per category — the contract's DoD forbids duplicate rows, and
  a stale status would misreport the current read); rows are never deleted or renumbered.
- `<FR>/.devloop/ROADMAP.md` if present — this feature's row for its **Boundary** and **depends[]**; a pinned
  boundary is a given, not a question.
- `<FR>/.devloop/CONSTITUTION.md` if present — conventions already decided there are never asked about.
- **A mid-pipeline discovery stated in the invocation** (a re-gate re-entry: a `REGATE
  spec-invalidating` discovery a later stage surfaced and the user forwarded here) — treat it as
  **triage evidence** and walk the taxonomy against it like any other input. It is ledger material by
  definition (the blocklist carve-out below); recording it is the point.
- **A `--from <path>` foreign-spec import** (drive passes this when invoked as `/devloop:drive
  <feature> --from <path>`; a standalone `/devloop:discuss <feature> --from <path>` works too) — Read
  the file and treat it as pre-seeded **triage evidence**: walk the taxonomy against it like any other
  input, per the section-mapping table in Import mode below. Strip the `--from <path>` token out of
  `$ARGUMENTS` **before** the Slugify step above (as drive does), so the path never enters the slug.

**Mode:** an `auto` token in the invocation (mirroring implement's `heal` token and plan's
`replan` token) selects autonomous mode. Token absent → interactive.

## Import mode (`--from`)

A `--from <path>` import maps the source file's sections to devloop destinations before the taxonomy
walk (step 1 below):

| Source section | Devloop destination |
|---|---|
| Problem Statement | `## Goal` |
| In scope / Out of scope | `scope` coverage category |
| Acceptance criteria (source ACs) | spec-stage evidence — recorded in IMPORT.md `## Source` only, **never answered here**; spec re-authors them |
| Dependencies | triage question candidate |
| `[Architect review required]` markers | triage question candidate |

Any source content not covered above walks the six categories the normal way (step 1). A source gap
marker — `[Needs clarification]`, `[To be established]`, `To be validated`, or a tracker `Not
Started` status — becomes a `Q<N>` candidate under whichever category its section maps to (defaulting
to `constraints`, or `edge/failure` when the marker is clearly a failure-mode gap, if the section
doesn't map cleanly); same filtering rules as any other candidate (step 3).

**Write.** The same write step (Phase 1, step 4) also writes `<FR>/specs/<slug>/IMPORT.md` `## Source` —
the `--from` path plus a snapshot of the source content, exactly as read **inside a fenced code
block** so `## Source` contains no raw `^## ` lines (a source's own headings, unfenced, would end the
section early and silently truncate it for every boundary-following reader — spec's re-authoring
read, drive's 2a section-match range, a later re-import's replace-in-place) — regardless of the
all-Clear outcome. The snapshot is what a later re-import replaces; its prior value stays in git
history as the durable inter-import diff (there is no automated diff step).

On a re-import (a `## Source` already exists for this slug), this write **replaces that section in
place** with the new snapshot — one of the places discuss overwrites rather than enriches (like the
`## Assessment` re-write below). `<FR>/specs/<slug>/IMPORT.md` carries exactly one `## Source`.

Schema and normative row form: `${CLAUDE_PLUGIN_ROOT}/skills/discuss/references/IMPORT.md`. Commit it
guarded so an unchanged re-import is a clean no-op rather than an empty-commit error (`--root <FR>`
omitted when FR is empty):
```
node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path specs/<slug>/IMPORT.md -m "chore(<slug>): import snapshot" --root <FR>
```
Exit 0 covers both committed and nothing-to-commit; nonzero = real git failure, stop and surface it.

**Invalidate the stale consumers (re-import only).** After that commit:
```
node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/<slug>/research.done .devloop/state/<slug>/spec.done .devloop/state/<slug>/plan.done .devloop/state/<slug>/implement.done .devloop/state/<slug>.heal-replan .devloop/state/<slug>.plan-replan
```
— the downstream consumers of the evidence
just overwritten, so a later plain `/devloop:drive <slug>` re-enters at research/spec and re-authors
against the revised source instead of resuming past it onto the stale mapping. **Not**
`discuss.done`: this is the stage running, and presence-only semantics stay correct for that resume.
A fresh import (no prior `## Source`) removes nothing. Idempotent when drive drove this re-import —
drive's own re-import re-entry clears the same markers before invoking this stage.

**Degrade.** If the file doesn't parse as a recognized spec format, treat it as plain prose input —
walk the six categories against the raw text as usual, and write no IMPORT.md (there is no
structured source to snapshot). **On a re-import** (a `## Source` already exists for this slug),
the same parse failure instead **stops-and-surfaces the whole invocation** — no Phase 1, Phase 2, or
Handoff runs: report that the revised source doesn't
parse as a recognized spec format and that the existing snapshot is stale with respect to this failed
re-import — never proceed to re-author from it, which would silently re-spec against the superseded v1.

## Phase 1 — triage (complete before any answering)

Detection, filtering, and the INTENT write all finish **before** any question is answered, so
detection is never biased by the effort of answering.

1. **Detect adversarially.** For each of the six coverage categories — `goal`, `scope`,
   `success-criteria`, `constraints`, `integration-surface`, `edge/failure` — ask *"what would a
   sharp reviewer say is unspecified here?"* and mark it Clear, Partial, or Missing. Draft a
   candidate question for every gap.

2. **Recognize and assess a bug report.** If the report is a stack trace, "X is broken/fails/
   crashes", "fix this bug", or otherwise names failing or incorrect behavior to correct — not a new
   capability — triage additionally runs a **read-only assessment**: no edits, no fix attempt of any
   kind. Determine the five `## Assessment` fields (schema and field meanings:
   `${CLAUDE_PLUGIN_ROOT}/skills/discuss/references/INTENT.md`):
   - **verdict** (`valid` / `likely-valid-needs-repro` / `invalid`) and **confidence** (root-cause
     confidence: `low` / `med` / `high`) drive the routing table below.
   - **severity** (`low` / `med` / `high`) and **blast-radius** (`zero` / `wider`, each with a
     required ` — <evidence>` clause) are **recorded only — nothing routes on either.**
     Blast-radius evidence is ordinary agent judgment reached with the `Grep`/`Read` tools discuss
     already has; this slice grants no new MCP/code-graph tool for it.
   - **route** (`inline` / `pipeline`) records what a two-way lane would have chosen. **Recorded
     only**: a bug always takes the pipeline path this slice (inline execution is deferred) — never
     wire this field to an actual branch.

   | verdict | confidence | outcome |
   |---|---|---|
   | `invalid` | any | stop + report; no fix, no commits, no branch |
   | any | `low` | stop + report; root cause not understood |
   | `likely-valid-needs-repro` | `med` / `high` | pipeline path |
   | `valid` | `med` | pipeline path (conservative) |
   | `valid` | `high` | pipeline path (inline is deferred this slice; `route:` may record `inline`, but the pipeline still runs) |

   The outcome column is executed by **drive**, which reads the written Assessment and decides
   whether to stop or continue its normal sequence — not by discuss itself. **Standalone
   `/devloop:discuss` on a bug never executes an outcome**: once the Assessment is written (step 4
   below) it reports the recorded verdict/confidence/severity/blast-radius/route and stops there.
   It does not run Phase 2 and does not hand off to spec/research the way it does for an ordinary
   feature. Only drive consumes `route:` and this table.

3. **Filter the candidates**, recording per category what dropped each casualty:
   - **Answerability** — keep `route=user` only for questions the user plausibly can answer from
     intent; questions needing investigation get `route=research`; otherwise assume.
   - **Blocklist** — never ask: stack/tooling choices CONSTITUTION or ROADMAP already pins;
     preferences with a platform default (record as an ASSUMPTIONS `(—)` entry instead); anything
     answerable by reading the repo. **Carve-out:** a discovery stated in the invocation (a re-gate
     re-entry) is ledger material — never dropped as "answerable by reading the repo".
   - **Affects-filter** — a question that changes no named downstream artifact (`SPEC`, `PLAN`, a
     section like `SPEC.AC`) is dropped or assumed.
   - **Dedup** — no two questions with the same `split=`.
   - **Caps** — ≤5 questions this gate pass, ≤10 total for the feature (across re-invocations).

   Each survivor carries the schema's required fields: stable `Q<N>` · `[category]` ·
   `route=user|research` · `affects=` · `split="<reading A> vs <reading B>"` · `[irreversible]`
   when reverting a wrong default would be expensive.

4. **Write (or skip).** **Goal re-derivation (re-run only):** when INTENT.md already exists, re-derive
   `## Goal` from the current request/source before evaluating the four outcomes below — a materially
   different reading (not a rewording) **overwrites `## Goal` in place**, the same replace-whole
   posture as `## Assessment` and IMPORT's `## Source`, with a one-line disclosure surfaced in the
   Handoff summary below; an equivalent reading leaves it byte-untouched. A first run has no prior
   Goal to compare against, so this step is a no-op on a fresh INTENT.md. Four outcomes:
   - **All six categories Clear** → write **nothing new** to Coverage/Questions/Answers (a Goal
     overwrite from the re-derivation above, if any, still lands — and is disclosed); report
     "intent clear — proceed to spec".
   - **Gaps found but every candidate filtered or assumed** → still write INTENT — the
     Partial/Missing coverage rows with their drop-notes, plus any ASSUMPTIONS entries — with no
     Q&A round. The coverage record is the point; all-filtered is not all-Clear.
   - **Questions survived** → write INTENT (Goal, Coverage, Questions) now, before any answering.
   - **A recognized bug (step 2)** → INTENT.md is **always** written — Goal, Coverage, and
     `## Assessment` — even when all six categories are Clear. This overrides the "write nothing"
     outcome above, because the assessment record is the point. `## Questions` is included only if
     candidates actually survived filtering, same as any feature. On re-assessment, `## Assessment`
     is **replaced whole, never appended** — one of the three documented replace-in-place
     exceptions to this file's "re-invocation enriches, never clobbers" rule, alongside `## Goal`
     and IMPORT's `## Source` (Inputs, above). See the INTENT.md contract for why.

   **Record decisions.** A choice that is *settled* — not open — lands as a `## Decisions` `D<N>`
   entry (the decision + a one-line rationale), append-only, IDs never reused. This includes a
   choice the **user volunteered without a question being asked**. A `D<N>` is not a `Q<N>` and is
   not derived from one; the stage=plan D-join checks each surfaces in SPEC or PLAN.

   Write to the exact schemas in `${CLAUDE_PLUGIN_ROOT}/skills/discuss/references/INTENT.md` and
   `${CLAUDE_PLUGIN_ROOT}/skills/discuss/references/ASSUMPTIONS.md` — the single source of truth for both formats.

   **A re-gate discovery lands in one of three shapes** (all recorded in this same Phase-1 write).
   **Dedup first:** a discovery whose fact is already recorded in the ledger — as a `Q<N>`, an
   `## Answers` entry, or a prior Coverage landing — is a duplicate: write **nothing** for it. The
   driver's re-gate no-progress bound depends on this. Otherwise:
   - **Open-question discovery** (the discovery opens a genuine gap) → draft it as a normal `Q<N>`
     (route=user or route=research per answerability). Phase 2 resolves it like any other question.
   - **Determined correction** (the discoverer supplied the evidence; nothing is open) → still write
     the `Q<N>` with `route=user` (the user is the veto surface) and `split="<what SPEC assumed> vs
     <what was found>"`. In this same write, immediately **append its `## Answers` entry citing that
     evidence**. Evidence is an Answer, never an ASSUMPTIONS entry (assumptions are chosen defaults,
     evidence is settled fact).
   - **Settled decision** (a determined correction that needs no question, since the choice is simply
     made with no veto surface to open) → a `## Decisions` `D<N>` entry (the decision + rationale), not
     a `Q<N>`. The stage=plan D-join carries it forward. **The test:** no veto surface = the discovery
     settles a choice the user never expressed a preference about — nothing recorded in the ledger is
     overridden. If it corrects or overrides a recorded Answer, Assumption, or anything the user chose
     or could contest, it is a Determined correction (Q+Answer — the user stays the veto surface),
     never a `D<N>`.
   - **At the cap** (ledger already holds 10 Qs): an **open-question** discovery takes the existing
     drop-or-assume valve (an ASSUMPTIONS entry or a Coverage drop-note). A **determined correction**
     can be neither `Q11` (the lint's hard bound) nor an `A<N>` (evidence is not an assumption) nor
     dropped (proceeding against a known-wrong SPEC is the failure a re-gate exists to prevent). Its
     landing is the **Coverage drop-note carrying the fact + evidence**, and the handoff routes to spec
     revision (spec reads the whole INTENT, Coverage included).

5. **Self-check after every write:**
   `node ${CLAUDE_PLUGIN_ROOT}/scripts/intent-lint.mjs <FR>/specs/<slug>/INTENT.md` — exit 0 or fix the
   printed violations and re-run before moving on. This also covers the `## Assessment` write for a
   recognized bug.

**A recognized bug (step 2) stops here.** Standalone `/devloop:discuss` on a bug does not proceed to
Phase 2 or the Handoff below — it reports the recorded Assessment and stops (only drive continues
the pipeline for it, per the outcome table in step 2).

## Phase 2 — resolve the route=user questions

**Skip-guard (both modes).** Never re-ask (interactive) or re-assume (autonomous) a `route=user`
question that **already carries a `## Answers` entry** — a determined correction seeds its Answer at
triage time (Phase 1), and re-answering it would duplicate a settled answer. In attended mode, the
closing summary instead **surfaces each such recorded correction for veto** rather than re-asking it.

**Interactive (default).** Batch every **unanswered** `route=user` question into ONE AskUserQuestion
round — ≤4 questions per call, chunked into consecutive calls when more survive; use each question's
`split=` readings as the options. Append the answers as `## Answers` entries (`- **Q<N>**: <answer>`).
Zero unanswered `route=user` questions (all routed to research, or already carrying Answers) → no round
at all: the INTENT stands; the Handoff below picks the destination.

**Autonomous degrade.** Trigger: the `auto` token; or AskUserQuestion absent from the available
tools (a call returns `No such tool available: AskUserQuestion`); or the user declines to answer.
Then self-answer each **unanswered** `route=user` question: choose the **reversible** reading as the
default and append an ASSUMPTIONS entry — `- **A<N>** (Q<N>): assume <chosen>, not <rejected> —
<one-line basis>. affects=<artifact>` — propagating `[irreversible]` from the linked question per the
schema DoD. A-numbering is append-only. **Skip any `route=user` question that already carries a
`## Answers` entry** (per the skip-guard above) — self-answering it would write a duplicate `A<N>` for
a settled answer. **Never self-answer a `route=research` question** — those stay open for the research
stage regardless of mode.

Re-run the Phase 1 lint command after every INTENT or ASSUMPTIONS write — the same INTENT-path
invocation also checks the ASSUMPTIONS sibling — and fix violations before handing off.

## Handoff

State the next step: unresolved `route=research` questions remain → `/devloop:research
<feature-name>`; none → `/devloop:spec <feature-name>` (all-Clear also goes to spec). Standalone only
(skip under the driver): tell the user to run `/clear` (or start a new session) for fresh context
before the next devloop command.

Summarize: a Goal re-derivation (if any, disclosed first), questions asked, answers recorded,
decisions recorded, recorded determined corrections awaiting veto, assumptions taken (call out
`[irreversible]` ones first), and what research must answer.
