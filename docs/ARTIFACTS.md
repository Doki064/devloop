# devloop — Artifact Format Contract (index)

Every stage-transition artifact is defined by a **contract file that lives in its writer stage's
`skills/<stage>/references/` dir** — writer and schema co-evolve in one place. devloop's pipeline is
artifact-handoff: each stage reads the prior stage's file and writes its own, so these formats are
the **API between stages** — one definition per artifact, no producer/consumer drift. This file is the
**thin index**: the table below and the shared Format philosophy that governs the whole set.
Consumers point at the specific contract file(s) they use; fall back to this index only where the
context is genuinely the whole artifact set.

## Format philosophy
- **Model-optimized Markdown, single source of truth.** Dense, structured, human- *and*
  machine-readable at once. No separate human docs; any prettier view is *derived* (regenerated),
  never a second authored source.
- **Principles, not ceremony.** Take the durable essence of the requirements/architecture standards
  — unambiguous, verifiable, traceable — enforced via falsifiable criteria + the trace matrix. Do
  **not** adopt IEEE 1016 / 42010 templates (human-doc apparatus that recreates the doc-sprawl
  devloop rejects).
- **EARS + check-method tag for criteria.** Requirement phrasing follows EARS (unambiguous,
  testable, model-parseable); the check-method tag says *how* verify checks it. Orthogonal, composable.
- **Every artifact carries a Definition of Done (DoD) checklist** — a self-check the next stage or
  `doctor` runs against the file. Stable typed IDs (`AC-N`, `T<N>`) are the traceability anchors.
- **Token-lean, always.** Every artifact is written for downstream consumers and costs tokens on every
  downstream read — no filler words, no restated context, no narrative prose. Every line must change
  what a consumer (planner/implementer/verifier/human) does; if a line could be deleted without
  changing consumer behavior, delete it.
- **Ephemerals archive on ship.** EPHEMERAL artifacts sweep to `.devloop/archive/<slug>/<timestamp>/`
  (machine-local, gitignored) after a successful push; git-tracked copies are never removed. A
  CONSTITUTION `Process docs: keep` principle opts a project out (kept committed, never swept).

## Contract index
Each contract lives with its writer stage; consumers reference the specific file(s) they read/write.

| Artifact | Contract file | Purpose |
|----------|---------------|---------|
| SPEC.md | `skills/spec/references/SPEC.md` | durable feature contract every downstream stage is graded against (+ EARS quick reference). |
| PLAN.md | `skills/plan/references/PLAN.md` | turns the SPEC into an executable, traceable task breakdown. |
| VERIFY.md | `skills/verify/references/VERIFY.md` | reasoning-blind evidence that criteria are met (artifacts + test output + git log). |
| REVIEW.md | `skills/review/references/REVIEW.md` | advisory quality findings recorded to disk — the deliberate inverse of VERIFY.md. (Durability class is EPHEMERAL; "recorded" here contrasts with a transient chat verdict, not with the DURABLE tier.) |
| INTENT.md | `skills/discuss/references/INTENT.md` | the feature's front door + question/decision ledger (+ the front-end-trio preamble). |
| RESEARCH.md | `skills/research/references/RESEARCH.md` | distilled findings answering the INTENT questions routed to research. |
| ASSUMPTIONS.md | `skills/discuss/references/ASSUMPTIONS.md` | defaults chosen without the user — the autonomous-degrade audit trail. |
| IMPORT.md | `skills/discuss/references/IMPORT.md` | import provenance — the source snapshot (from an import or a seed) plus the AC-coverage mapping spec re-authors from it. |
| .devloop/ROADMAP.md | `skills/init/references/ROADMAP.md` | lean cross-feature ordering + dependency index. |
| .devloop/CONSTITUTION.md | `skills/init/references/CONSTITUTION.md` | the project's thin, non-negotiable principles. |
| .devloop/CONFIG.md | `skills/init/references/CONFIG.md` | opt-in per-agent model tiering plus the pipeline-behavior toggles. |
| docs/learn/*.md | `skills/learn/references/LEARN.md` | stamped, regenerable reference docs (module map, conventions, test shape) for read-on-demand comprehension. |

---

## Named but unbuilt
<!-- Resume core (drive `.done` markers + `.devloop/state/active` + resume-entry) + doctor derive per-stage
     state from markers + git directly — no authored PROGRESS.md needed for resume or diagnosis. -->
- **PROGRESS.md** (derived, `specs/<slug>/`) — a human-readable per-task snapshot, deliberately
  unbuilt and carrying no contract file: nothing consumes it today, and resume derives from markers +
  git. Specify a schema when a consumer exists.
