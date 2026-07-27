# devloop — Architecture

The design reference for devloop. This is a read-on-demand reference doc (denser than CLAUDE.md by design). Read it before changing pipeline stages, gates, agents, or layout.

## Positioning
devloop takes **Spec Kit's spec-as-contract rigor** but rejects its **linear rigidity**, and is deliberately leaner than gsd (whose doc-sprawl and verifier-context-loss we avoid).

- **Spec Kit** is rigid because it lacks traceability + re-gating, so a requirements change regenerates plan→tasks→implement from the top.
- **gsd** is flexible but partly via ad-hoc deviation handling, where quality leaks.

**devloop's flexibility = scoped re-entry, not loosened rigor:** blast-radius re-gating + contract-down/evidence-up traceability + bounded working set mean a change re-runs only what it affects. The SPEC contract is the invariant; the re-run scope is what flexes.

## Pipeline
Per feature: `discuss → research → spec → plan → implement → verify → ship`, with cross-cutting `doctor` (pipeline health) and advisory `review` (quality). `discuss`/`research` are **uncertainty-gated** (skip when intent is clear); `spec → ship` always runs. A **driver** sequences it autonomously; each stage is also runnable standalone (`/devloop:drive <feature>` vs `/devloop:<stage> <feature>`).

| Stage | Kind | Notes |
|---|---|---|
| discuss | skill (inline) | Interactive Q&A; degrades to autonomous (self-Q&A, records ASSUMPTIONS). Appends Answers to the triage-seeded INTENT (triage emits the open-questions ledger). |
| research | skill→agent | Isolated, may fan out parallel researchers. Mode-aware (greenfield=external; brownfield=+internal). Bounded by open-questions; unanswered→named risks. |
| spec | skill (inline) | Convergent. DURABLE SPEC.md: mechanically-checkable criteria (Truths/Artifacts/Links) with criterion IDs. |
| plan | skill→agent | SPEC.md → tasks tagged `tdd|standard`, scope-token, `[P]` parallel marker, deps. Each task fits **one context window** (coherence-cliff law). |
| implement | skill→agent | Per-task; TDD tasks do RED `test(scope)` → GREEN `feat(scope)` → optional REFACTOR. `isolation: worktree` + `baseRef: head` (Phase 5; current build works the current tree). Comprehension-first (query code-graph before writing). |
| verify | skill→agent | **Reasoning-blind**: judges artifacts + real test output + git log, never the implementer's narrative. Parameterized (plan-verify=goal-backward; impl-verify=run tests + TDD-commit check). |
| ship | skill (inline, `disable-model-invocation:true`) | Push branch + open PR **only** — never auto-merge/force-push/push-to-default. PR = the human checkpoint. Idempotent. |
| doctor | skill→agent | Pipeline-health diagnostic (distinct from verify): artifact consistency, staleness/drift, stage coherence, git hygiene. Report + optional `--fix`. On-demand + auto pre-resume. |
| review | skill→agent | Advisory quality lane (reads & judges — the inverse of verify). Parameterized `target=plan\|impl\|spec` (spec = a pre-plan completeness audit hunting the AC a frozen SPEC never requires, advisory). plan-review at the plan→implement seam; impl-review on-demand pre-ship. Findings only, never gates. |

**Agents are FUNCTIONAL** (researcher/planner/implementer/verifier/doctor/reviewer), not a persona team — role expertise as concrete in-prompt directives (persona prompting gives no accuracy gain; wins come from task-decomposition + structured artifact handoffs).

## Core principles
1. **Spec = contract.** Every criterion falsifiable and **maps to a test**; verify flags unmapped criteria. Untestable → explicit lower-confidence tier / human checkpoint (named holes, not silent).
2. **TDD gate = defense in depth.** Ship blocked on verify PASS.
   - (a) implement procedure IS red→green→refactor.
   - (b) verify HARD-FAILs if a `tdd` task lacks `test(scope)→feat(scope)`.
   - (c) tag-aware blocking hook (reads PLAN scope tags, JSON `deny` only on confirmed violations).
3. **Bounded working set.** A stage reads only `specs/<feature>/` + dependency SPECs + thin CONSTITUTION — never the whole project. Cross-feature regressions caught by **running the full test suite** (executable memory that doesn't rot). SPEC durable; process docs archived on ship.
4. **Autonomy guardrails.** Tests+SPEC **read-only** to the heal loop (path-guard hook) — prevents reward-hacking the verifier. Self-heal capped (3) + no-progress early-abort. **Fail closed** unattended. Reasoning-blind verifier/doctor. Scope-drift guard (re-anchor on frozen SPEC).
5. **Context hygiene.** Subagent isolation + file handoff = external memory; artifacts are distilled decision records, never transcripts; stages prompt a `/clear` between standalone runs.
6. **Docs are routers, not dumps** (honored + enforced). Lean; plain-path pointers not eager `@`-imports; instruction budget ~150–200 lines; prune test. devloop generates structure, prompts human for judgment. Doctor has a doc-hygiene check.
7. **Two-knob gating.** Entry gate = **uncertainty** (skippable); exit gate = **blast-radius/irreversibility** (mandatory when revert is expensive). Never gate every node.
8. **Contract-down / evidence-up** = bidirectional traceability. Orphan requirement = BLOCK; orphan test = WARN. Exit gate = coverage query over the trace matrix.

## Uncertainty-gating (discuss/research)
A cheap **triage** (decoupled detection) emits an open-questions list — the **list is the signal, not a vibe** (LLMs under-ask).

- **Coverage.** Fixed **coverage taxonomy** each Clear/Partial/Missing; **caps ≤5/gate, ≤10/feature**; all-Clear → skip to spec.
- **Question shape.** Each question carries an interpretation-split + the named downstream artifact it changes (else record-as-assumption or drop).
- **Framing.** Detection framed adversarially.
- **Second axis.** Irreversibility.
- **Filters.** Answerability, dedup, blocklist.
- **Re-gate mid-pipeline** by blast radius: spec-invalidating→research/discuss (global); plan-only→local re-plan; step-local→in-place. Classification lives in the **discovering stage**: planner/implementer surface a `REGATE <tier>:` line, while verify stays reasoning-blind (classification is diagnosis, not a decision script — it is semantic judgment). The re-gate **record** is the INTENT ledger itself, via discuss's enrichment path (append-only `Q<N>`, caps include re-gating).

## Orchestration, autonomy & resume
- **Driver = fat orchestrator skill** (plugin-dev `create-plugin.md` pattern: Skill+Task+TodoWrite, embedded sequence). Orchestration-Agent pattern (Plan→Prepare→Execute→Monitor→Verify→Report; "phase failure: retry then report and stop"). Deterministic gate checks in `scripts/`/hooks; no literal message-scripting. May use **nested subagents** to keep per-stage output out of driver context.
- **Resume = derive from artifacts** (no global journal). **Atomic writes** (temp-same-dir → fsync file → rename → fsync dir; write-once) + per-stage rename-last `.done` marker. **Implement resumes per-task from git** even on context-limit (PreCompact checklist flush deferred to Phase 5 — resume derives from git alone). **Dirty tree** → doctor preserves (never discards), surfaces attended, fail-closed unattended.

## Bootstrap (greenfield vs brownfield)
Auto-detect is **greenfield-vs-brownfield only**. Stack/config/test-command detection is **brownfield-only** (they only exist to detect there). `/devloop:init` (or driver auto-runs on un-bootstrapped repo).
- **Greenfield:** scaffold only (ROADMAP + thin forward-looking CONSTITUTION); stack chosen in spec/plan; test command established at first implement, then recorded.
- **Brownfield:**
  - Refreshable LEARN pass (drift-stamped, incremental) → read-on-demand reference docs (not constitution bulk).
  - Code-graph via codebase-memory-mcp for reuse/impact discovery (degrade to grep/read).
  - Respect/augment existing CLAUDE.md: never clobber; enforce guideline as discipline, never append as text; doctor flags+offers refactor with confirmation.

## Disk layout
- **Naming.** UPPERCASE artifact names (ROADMAP/CONSTITUTION/SPEC/PLAN/INTENT/RESEARCH/VERIFY/REVIEW/PROGRESS/ASSUMPTIONS.md); CLAUDE.md/README.md fixed; hidden markers lowercase.
- **Placement.** HYBRID metadata (human docs under `specs/<slug>/`, at the repo root; machine state under gitignored `.devloop/state/`). SEPARATE `CONSTITUTION.md`, CLAUDE.md points to it.
- **`.devloop/` namespace.** `.devloop/` is devloop's committed namespace (the Spec Kit `.specify/` analogue): `.devloop/ROADMAP.md` and `.devloop/CONSTITUTION.md` are committed durables; everything else under `.devloop/` — `state/` (flat one-shots + per-slug `<slug>/<stage>.done` marker dirs) and `archive/` — is gitignored machine state.

**Plugin repo** (will also carry per-project artifacts — dogfooding):
```
.claude-plugin/plugin.json · CLAUDE.md (router→docs/) · docs/ (per prune-test)
skills/ drive + spec|ship (inline) + plan|implement|verify|doctor|review (thin→agent) + discuss|research (Phase 3) + init|learn|decompose|adopt (Phase 4)
        each: SKILL.md
agents/ planner|implementer|verifier|doctor|reviewer.md + researcher.md (Phase 3) + learner.md (Phase 4)
hooks/ hooks.json + scripts/ (tdd-gate, heal-guard; Phase 5 adds readonly-paths + invariant hooks)
scripts/ deterministic gate checks + tests (atomic-write, doctor-scan, replan-decision, intent-lint, roadmap-lint, learn-stale)
```
**Per-target-project:** `CLAUDE.md · src/+tests/ · docs/ · .devloop/ROADMAP.md (lean index: slug·status·goal·risk·depends[]·Boundary) · .devloop/CONSTITUTION.md · .devloop/state/ (active, heal-active, one-shots, <slug>/<stage>.done — gitignored) · .devloop/archive/ (gitignored) · specs/<slug>/ (SPEC/IMPORT durable · PLAN · INTENT/RESEARCH/VERIFY/REVIEW/PROGRESS/ASSUMPTIONS ephemeral, no <stage>.done)`

Durability: DURABLE (accumulates) = SPEC + IMPORT + ROADMAP + CONSTITUTION. EPHEMERAL (archive on ship) = INTENT/RESEARCH/PLAN/VERIFY/REVIEW/PROGRESS/ASSUMPTIONS. DERIVED (regen) = PROGRESS, trace matrix. Every project (devloop included) has CLAUDE.md → docs/ created on-demand per prune test.

## Phased build roadmap
MVP-first; each phase independently testable; implementation decisions deferred to the phase that needs them.

**Deferral handshake (build-time convention).** A deferral is a `DEFERRED(Phase N):` marker at the change site — greppable, never a separate authored ledger (single source, no drift).

- **Two-way.** The introducing phase writes the marker; a phase is not done until `grep -rn "DEFERRED(Phase <N>)"` for its own number returns nothing unresolved — each match is implemented, or explicitly re-deferred with a *new* phase + reason.
- **Naming rules.** A marker **may** name the current phase — a legitimate later-slice deferral within it (e.g. the TDD hook deferred to a later Phase-1 slice), which the phase's own close-gate must clear. A marker naming an **already-completed** phase is drift, caught by the **phase close-gate grep** itself (`grep -rn "DEFERRED(Phase <N>)"`, run per the `.claude/rules/build-routing.md` routing rule when closing a phase) — a build-time scaffold for developing devloop.
- **Product scope.** The product `doctor` stage does **not** carry a deferral-drift check: a driven user project has no `DEFERRED(Phase N)` markers (the product surfaces un-done work via verify's `MANUAL`/`BLOCK` rows, not phase markers), so this convention is **not** product runtime behavior.
- **Phase 0 — Scaffold.** **Complete** (merged to main). plugin.json, repo skeleton, CLAUDE.md router. Validate: `claude --plugin-dir .`, `claude plugin validate`.
- **Phase 1 — Core SDD-TDD loop (MVP).** **Complete** (merged to main). spec, plan, implement, verify, ship skills + planner/implementer/verifier agents + tag-aware TDD hook + review skill/reviewer agent (a quality-lane slice added mid-phase — **not** in the original Phase-1 scope). One feature end-to-end per-stage.
- **Phase 2 — Orchestration + autonomy + resume.** **Complete** (merged to main). (PROGRESS derived + PreCompact flush re-deferred to Phase 5 — polish, no consumer yet.)

  **Built:**
  - The `drive` skill (`/devloop:drive <feature>`) sequences spec→plan→(plan-verify+plan-review)→implement→verify and stops at the ship boundary (ship stays human-invoked).
  - The **self-heal loop** (heal-scoped readonly guard).
  - The **resume core** — atomic-write helper (`scripts/atomic-write.mjs`), per-stage `.devloop/state/<slug>/<stage>.done` markers, `.devloop/state/active` pointer, drive resume-entry (skip completed stages), fail-closed on inconsistent state.
  - **doctor** — the pipeline-health diagnostic (`scripts/doctor-scan.mjs` + `agents/doctor.md`): marker/artifact consistency + work-safe fix, dirty-tree preserve + fail-closed-unattended, git hygiene, wired into drive pre-resume so an inconsistent state self-heals instead of dead-ending.
  - The **plan-review→re-plan loop + durable REVIEW.md** — advisory and *convergence-terminated* (`scripts/replan-decision.mjs` re-plans while findings strictly shrink, then continues to implement — the deliberate inverse of self-heal's fail-closed exhaustion, keeping review "findings only, never gates").
- **Phase 3 — Front-end + gating.** **Complete** (merged to main).

  **Built:**
  - The INTENT/RESEARCH/ASSUMPTIONS artifact contract.
  - **discuss** (triage embedded as phase 1, `auto` autonomous degrade) + `scripts/intent-lint.mjs` (gate exit semantics).
  - **research** (thin skill → `agents/researcher.md`: skill-side fan-out, single-point section-targeted merge, mode-aware greenfield/brownfield, bounded by the ledger, unanswered→named risks) + the stage-gated Q-join lint extension (`stage=research|spec`) + spec's ASSUMPTIONS wiring and terminal Q-join self-check.
  - **Mid-pipeline re-gating by blast radius** — `REGATE <spec-invalidating|plan-only>` classification in the discovering agents (planner/implementer; verify stays blind), skill-side surface-and-route, discuss's re-gate enrichment (determined-correction Answers seeded at triage, the Phase-2 skip guard, at-cap landings), SPEC revision semantics (amend/add/withdraw + unbolded `(was AC-N)` notes, replace only pre-downstream), the planner's dual-source `replan` (REVIEW.md and/or a stated discovery, fail-closed on neither), and the `stage=spec` dup-AC + Q-id-boundary lint rules.
  - **Drive integration of the front-end** — drive steps 0a/0b (discuss inline with a bare-lint artifact gate; research gated owed-then-satisfied: a section-scoped `route=research` Q-check before the `stage=research` lint, so a no-questions ledger skips clean instead of wedging; the spec seam gated by the `stage=spec` Q-join lint when INTENT exists), `discuss.done`/`research.done` as evaluation markers (no artifact implied — a stated asymmetry) in a five-stage resume entry, REGATE routing at all four return sites (first plan, re-plan loop, normal implement, heal) via the shared plan-only route and global re-gate (stale-marker invalidation, ledger-`cmp` byte-identity as the no-progress bound, backed by discuss's dedup-first landing rule), doctor's bare-lint `intentLintViolations` field (BLOCK auto / ISSUES attended), and the `/devloop:discuss` command forwarder (since folded into the skill by the Phase-3.5 commands→skills migration).
- **Phase 3.5 — Modernization + hardening riders** (post-Phase-3, pre-Phase-4). **Complete** (merged to main, PR #15). A sequenced batch, then independent riders.

  **Batch:**
  1. **spec-by-example rider** (landed) — optional `e.g.` example sub-lines under ambiguous ACs, invisible to every `**AC-N**` consumer.
  2. **artifact-contract split** (landed) — writer-owns skill-local layout (`skills/<writer-stage>/references/<ARTIFACT>.md`; `docs/ARTIFACTS.md` becomes a thin index; ROADMAP/CONSTITUTION schemas stayed in the index until Phase 4's init became their writer — they now live in `skills/init/references/`).
  3. **commands→skills migration** (landed) — `commands/*.md` is a legacy layout loaded identically to skills; fold `argument-hint`/`$ARGUMENTS` into the SKILL.mds, delete `commands/`, retire bare `/devloop` in favor of `/devloop:drive`.

  **Riders** (all landed; adopted from a 2026-07 survey of spec-kit / GSD / BMAD / superpowers / OpenSpec):
  - **reverse-trace audit** in verify — beyond "every AC implemented", check "every implementation traceable to an AC"; a `contradicts` finding (code violates a spec statement) gates like a missed AC, `unrequested` (no AC backing — scope creep) stays advisory (legitimate false positives: refactors, helpers).
  - **plan-exit coverage lint** — block plan completion unless every `AC-N` appears in some task's `covers=` or under Coverage gaps, and every `covers=` id is a real AC (`intent-lint stage=plan` in the plan skill's exit self-check; INTENT-less standalone plans skip the mechanical check — the driver path always has INTENT).
  - **INTENT Decisions ledger** — `D-N` entries for discuss-settled decisions + a join lint into SPEC/plan (same shape as the Q-join).
  - **heal-exhaustion escalation** — exhausted self-heal emits a REGATE discovery: at most one auto re-plan (plan-radius only; wider radius stops immediately), a second exhaustion always stops; the re-gate itself is silent (the REGATE ledger is the durable trace) but every unattended stop actively notifies the user.
  - **research spikes** — worktree-isolated feasibility runs for `route=research` questions reading can't answer; the only surviving artifact is a verdict (VALIDATED/INVALIDATED + evidence), spike code never merges.

  **Considered-and-rejected** (recorded so they aren't re-litigated):
  - WAIVED/CONCERNS gate states (withdrawing an AC to Out-of-scope IS the waiver — single source of truth).
  - Delta-spec change folders (conflicts with SPEC's revise-in-place semantics).
- **Phase 4 — Brownfield + multi-feature.** **In progress.**

  **Built (slice 1 — init bootstrap core):**
  - The `init` skill (`/devloop:init` — greenfield/brownfield classification with a deterministic floor + own-artifacts exclusion, never-clobber scaffold of ROADMAP.md + thin CONSTITUTION.md per writer-owned contracts at `skills/init/references/`, machine-state gitignore entries, always-committed `chore(init)` scaffold, no `.done` marker — artifact presence is the idempotency signal).
  - `scripts/roadmap-lint.mjs` (six-column table, per-row exact-6-cell arity, slug non-empty, slug uniqueness, depends resolution, status ∈ active|planned|shipped, Boundary non-empty; header-only passes).
  - Spec's ROADMAP row minting + the **ROADMAP commit-ownership invariant** (init/spec/ship each commit their own scoped `chore` mutation immediately — an uncommitted tracked-file change is not doctor machine-noise).
  - Ship's pre-push `shipped` flip.
  - Drive's bootstrap precondition (auto-runs init, hybrid-by-mode) and the **branch-before-spec reorder** (mint/artifacts/flip all reach the PR; the branch step keeps its always-run-regardless-of-entry property). `--from` runs branch before 0a, so import snapshots — previously the one artifact commit upstream of the branch — reach the PR too.

  **Built (slice 2 — brownfield LEARN pass + code-graph):**
  - The `learn` skill (`/devloop:learn` — repo-level, refreshable, greenfield clean no-op) + `learner` agent writing stamped regenerable `docs/learn/` reference docs (writer-owned contract `skills/learn/references/LEARN.md`: per-file stamped ownership — an unstamped file there is foreign, never touched; sha + path-prefix scope stamp; wholesale-rewrite lock-file model with the uncommitted-edit disclosure) and returning evidence-cited constitution proposals the skill merges under hybrid-by-mode authority (commit-ownership site four, `chore(learn)`, snapshot-delta restore on failure).
  - `scripts/learn-stale.mjs` (deterministic staleness: drift vs scope prefixes with own-output exclusion, reason tokens `drift|uncommitted|no-stamp-parse|unknown-sha`).
  - Doctor's `staleLearnDocs` advisory (ISSUES in both modes, never BLOCK).
  - Drive's precondition learn trigger (first-pass backfill + refresh, gated on `plan.done` absent with an ungated `uncommitted`-reason cleanup bypass, learn-before-doctor ordering).
  - Planner/implementer comprehension-first discipline (read `docs/learn/` as verify-first hints, query the codebase-memory-mcp code-graph when present, grep/read degrade — absent-server mixed tools lists verified spawn-safe against the binary).

  **Built (slice 3 — archive-on-ship + cross-feature memory):**
  - Ship's post-push archive step (explicit two-part gate: push/PR success AND `ship.done` on disk — step 8's best-effort write must have landed before VERIFY.md may leave; sweeps the ephemeral docs + the five pipeline markers + the per-slug heal-replan into machine-local gitignored `.devloop/archive/<slug>/<utc-ts>/`; a git-tracked file is never moved — tracked leftovers are counted and disclosed; SPEC.md and `ship.done` stay) plus the gh-independent already-shipped clean stop.
  - The `Process docs: keep` CONSTITUTION retention directive — one deterministic verbatim-token grep quoted byte-identically in ship and drive (prose variants deliberately unrecognized: two independent model reads of the same policy was the reviewed-out divergence bug); keep = commit-and-never-sweep, absent = archive default with drive's artifact commit narrowed to SPEC.md only.
  - Re-driving a shipped slug re-enters at discuss over the durable SPEC as a disclosed revision cycle — zero doctor/drive logic changes needed because the markers leave with the docs.
  - Cross-feature memory = the full-suite test-command pin in the PLAN contract + planner (the test suite is the durable memory; deliberately nothing more).

  **Built (slice 4 — bug lane, one-way):**
  - Discuss triage recognizes a bug report and writes a read-only `## Assessment` (verdict/severity/confidence/blast-radius/route) into INTENT.md — replaced-whole on re-assessment, `invalid`/low-confidence stops before any branch.
  - Drive routes it as an ordinary front-door feature (a section-scoped grep at 0a stops on `invalid`/`low`, else the normal sequence — `route:` is recorded-only, never branched on).
  - Spec authors a single `truth`-tagged `AC-1` stating the **corrected** behavior (the repro test IS the AC, so verify cannot pass without exercising it).
  - `intent-lint` gains three `## Assessment` rules.

  **The inline fix path was cut** (reversal recorded in `.claude/plans/phase3.5-framework-steals.local.md` decision 7): 12 review rounds put ~25/27 blocking findings on the verifier-less inline branch while the slim-pipeline path needed zero new code, so every bug takes the pipeline and `route:` stays a recorded-only field that keeps the inline door open on evidence. This amends the two-way design decision 7 originally settled.

  **Built (slice 5a.1 — foreign-spec import core, MVP):**
  - `/devloop:drive <feature> --from <path>` (drive parses `--from` before slugify, doctor flag-parse posture; standalone `/devloop:discuss --from` also works) imports a foreign feature-spec as *pre-seeded intake* through the front door — discuss Reads the source, maps its sections, turns gap markers (`[Needs clarification]`, tracker `Not Started`) into questions, and writes a **DURABLE** `specs/<slug>/IMPORT.md` `## Source` snapshot (committed `chore(<slug>): import snapshot`).
  - Spec reads that evidence, re-authors each source AC into a falsifiable EARS + check-tag criterion (never copied verbatim into SPEC), and writes the normative `## AC mapping` coverage table (`covered|narrowed|out-of-repo`, one row per source AC, none silently dropped).
  - A **drive step-2a safety gate** mirrors the bug-lane `## Assessment` anchored `grep -Eq` on that mapping and stops-and-surfaces before plan when any AC is `narrowed`/`out-of-repo` (spec does not prompt — the gate is the single surfacing point, so autonomous drive never silently assumes a dropped source AC), also stopping on a missing `## AC mapping` (false-STOP over silent-proceed).
  - New `IMPORT.md` artifact contract (`skills/discuss/references/`, two single-writer sections).
  - **2a acknowledgment**: a stop's divergence is accepted via a whole-file-hash ack marker (`.devloop/state/<slug>.import-ack` = `git hash-object specs/<slug>/IMPORT.md`) — self-invalidating on any IMPORT.md change, swept on ship; and 2a fires on any run whose resume entry is plan or later (closing the positional-gate resume seam).

  **Built (slice 5a.2 — `planned` ROADMAP status):**
  - The roadmap-lint status enum gains `planned` (a slice carved out but not yet built) across `scripts/roadmap-lint.mjs` + its test + `skills/init/references/ROADMAP.md` (producer-agnostic contract, until 5a.3 names the minter) + this doc.
  - Spec flips a `planned` row to `active` on the first drive of that slug — editing only the status cell (mirrors ship's flip), `planned`-conditional so a re-driven `shipped` row is never reset (GI-8 lint enum + GI-12 headless flip pass).

  **Cut:** the multi-slice **split** that mints `planned` rows was cut to 5a.3 — two independent fresh-reviewer rounds concentrated every blocking finding on the split-under-drive interaction (a phantom-parent march-past-stop + a `driven` suppression guard that is *structurally* un-headless-testable — the slice-4 cut signal), and the split's natural home is the Mode-2 adapter, which drive never invokes.

  **Built (slice 5a.3 — Mode-2 decomposition-seam adapter + multi-slice split):**
  - A standalone, drive-free `decompose` skill (`skills/decompose/SKILL.md`) an external decompose-menu engine surfaces by tool-agnostic description-match; it partitions a feature spec along the single-engineer/single-repo axis and, per slice, mints a `planned` ROADMAP row (batch-mint → lint-once → one commit, then per-slice `## Source` subset seeds) and stops at scaffold — never invoking drive (the drive-free home the 5a.2 cut required: the split scaffolds-and-stops with no phantom-parent, no suppression token).
  - Attended by default (AskUserQuestion for the split proposal + slug-collision), with a headless degrade (1:1 proceeds, a genuine N>1 stops-and-surfaces rather than silently collapsing a multi-repo source into one axis-violating slice).
  - A consistency sweep generalizing the IMPORT.md + ROADMAP contracts and their readers (spec/drive/init/ARTIFACTS) from `--from`-only to a second decompose-seed origin/producer — the `## AC mapping` gate read-contract and grep bytes byte-untouched (enumeration-verified after five fresh-review dogfood rounds each caught one more stale sibling).
  - GI-7 (multi-slice → `planned` rows + mechanical subset floor + inter-sibling-depends batch-ordering), GI-9 (stops at scaffold), GI-10 (no org names), GI-14 (a plainly-driven seeded sibling flips `planned→active`, re-authors from the seed, the step-2a gate evaluates) all pass live headless.

  **Built (slice 5a.4 — REGATE re-import of a revised source):**
  - `/devloop:drive <feature> --from <path>` on an already-imported slug (`IMPORT.md` present) re-imports a *revised* source, made **symmetric to the 5a.1 import flow** — a new drive **re-import re-entry** branch detects `--from` + existing IMPORT.md and invalidates the front-door + downstream markers (`rm -f discuss.done research.done spec.done plan.done implement.done .devloop/state/<slug>.heal-replan .devloop/state/<slug>.plan-replan` — the two front-door markers **prepended** to the four the global re-gate clears, because the source itself changed; it forces discuss to re-run even from a mid-flight resume state, so a plain resume must omit `--from`).
  - Discuss **replaces `## Source` in place** under the `git diff --cached --quiet ||` empty-commit guard (an unchanged re-import no-ops).
  - Spec **replaces `## AC mapping` in place.** An appended duplicate would let drive's 2a `sed -n '/^## AC mapping/,/^## /p'` grep the stale prior section and silent-pass. This is the first re-spec over an existing mapping, so a new exactly-one-`## Source`-and-one-`## AC mapping` invariant is pinned in the contract + both writers, which replace their section in place — discipline **plus** drive 2a's exactly-one section-count backstop (reversed by user decision 2026-07-26, after an empirical probe proved the appended-duplicate silent-pass live).

  **The diff step was cut** (a user-confirmed reversal of the earlier "diff prior snapshot before overwrite" pin): re-import walks the revised source cold exactly like a fresh import, `enrich-never-clobber` dedups the questions, and the coverage-change→2a-stop path is carried entirely by spec re-reading the overwritten `## Source` — no automated diff step (git history is the durable inter-import diff).

  **GI-11** proven live headless: a revised source narrowing an AC (an out-of-repo integration added to AC-1) drove `## Source` overwrite to v2, a `narrowed` mapping row, and drive's step-2a **STOP before plan** with the divergence surfaced; the seeded state also surfaced (and validated) the committed-`.done`-marker doctor BLOCK before the branch ran.

  **Built (slice 5b — framework detect-and-import, Spec Kit + GSD):**
  - A standalone, drive-free `adopt` skill (`skills/adopt/SKILL.md`, a `decompose` sibling triggered by intent, **not** wired into drive — the phantom-parent verdict binds it) that carries a prior framework's existing specs into devloop.
  - It detects a prior framework via a marker table — Spec Kit's `.specify/` (web-verified against live `github/spec-kit`) and GSD-Core's `.planning/ROADMAP.md` with a parseable `## Phases` roster; init detects **neither** (detection lives in the skill, so the greenfield-vs-brownfield auto-detect axis is unchanged) — enumerates repo-root `specs/<NNN-name>/spec.md` (Spec Kit) or the roster's phases via a section-agnostic `### Phase <N>` block scan (GSD; `## Backlog` excluded; completion checkbox-derived, never from dirs), and — attended, full set offered — reuses decompose's batch-mint→lint-once→commit→per-slice-seed to mint a `planned` ROADMAP row + a `specs/<slug>/IMPORT.md` `## Source` seed per feature, then stops at scaffold. Headless posture is per-arm: Spec Kit N>1 stops-and-surfaces (1:1 proceeds); GSD's headless subset is fixed to the checkbox-derived pending roster and proceeds (collisions, both-marker ambiguity, or a source-identity flag still stop).
  - **Load-bearing:** the devloop slug is **disjoint** — Spec Kit strips the full leading numeric prefix (`\d{3,}-`, or the `--timestamp` rider's `\d{8}-\d{6}-`), GSD slugifies the roster title with a pinned normalization (`&`→`and`, other punctuation runs→one hyphen) — so devloop's `specs/<slug>/` never co-locates with — and on a case-insensitive FS clobbers — Spec Kit's repo-root `specs/<NNN-name>/` originals (kept byte-untouched, never a LEARN-pass absorb — that earlier framing was superseded once init/learn's real division of labor was read); GSD sources live under `.planning/`, never repo-root `specs/`, so this clobber class cannot arise for that arm.
  - Own-outputs re-detection is guarded case-independently by a devloop-artifact exclusion, not filename case.
  - init gains a generic brownfield `adopt` hint, and a producer-agnostic umbrella sweep genericizes the `## Source`-producer / `planned`-minter mentions across the IMPORT.md/ROADMAP contracts + readers (no closed roster anywhere).
  - Constitution principle-seeding is now **built** (see the Post-Phase-4 roadmap entry below);
    **BMAD is retired, demand-gated** — a marker-table row + arm lands when a real BMAD repo shows
    up, since its format facts need re-verifying live at that point rather than assumed now.
  - GI-15 proven live headless; 4 dogfood rounds (a recurring enumeration class dissolved by restructuring the sweep, not patching it).

  **Built (namespace slice — `.devloop/` as the committed home):**
  - `ROADMAP.md` + `CONSTITUTION.md` relocate from the target repo's root into committed `.devloop/` (the `.specify/` analogue — dissolves the foreign-root-ROADMAP collision class). ALL machine state is fenced under gitignored `.devloop/state/` — the flat `active`/`heal-active`/`<slug>.*` one-shots + snaps, and per-slug marker dirs `.devloop/state/<slug>/<stage>.done` — so `specs/<slug>/` is purely committed content and the committed-marker hazard class dissolves structurally (doctor's BLOCK stays as re-keyed backstop). `specs/` and `.devloop/archive/` stay put.
  - Prefix-swap cutover across ~25 prose/script surfaces with exactly three authorized logic edits: doctor's dirty-tree noise re-key + `--untracked-files=all` (plain porcelain collapses a fully-untracked dir to one unclassifiable line), doctor's pathspec-only committed-state re-key (`git ls-files -- '.devloop/state'` — verdict logic untouched), and ship's archive-sweep split (docs loop on `specs/<slug>/`, marker + one-shot loops on `state/`, the ls-files tracked-file guard kept on both file loops).
  - Reserved-slug rule: `active`/`heal-active` are banned slugs (a collision suffixes `-feature`) at ALL 10 slugify sites — drive's "each stage slugifies identically" invariant forces the clause everywhere, not just the minting front door (a `heal-active` marker dir would silently arm the readonly heal guard via `statSync`).
  - init scaffolds the two-line fence (`.devloop/state/` + `.devloop/archive/`); headless scratch fixtures now seed the committed durables AND the fence lines.
  - GI-21 (scaffold + byte-identical never-clobber re-run) and GI-22 (three legs: markers land in `state/` with doctor CLEAN + `chore(<slug>)`-scoped ROADMAP mint; marker-resume skips completed stages while a pre-seeded one-shot survives; fresh-run reset clears stale one-shots) proven live headless.

  **Considered and rejected — initiative/epic grouping** (co-locating related feature specs + a
  sub-index between project-root ROADMAP and `specs/<slug>/`): YAGNI, 2026-07-27 — `depends[]` +
  Boundary already express cross-feature relationships; decompose/adopt mint sibling sets with
  inter-sibling `depends` wired at mint time; the real GSD migration landed flat with no nesting
  need; a nesting layer would touch every stage's bounded-set path for a need that hasn't shown up.
  User-confirmed.

  **Bug-lane inline path** (retired 2026-07-27) — the two-way design routed zero-blast-radius bugs to a guarded inline fix + repro test bounded by the Phase-3.5 heal-escalation rule; slice 4 shipped assess + pipeline only and deferred inline, the recorded `route:` accumulating the evidence to revisit it. Retired as won't-do unless the accumulated `route:` evidence shows demand; the cut rationale at the slice-4 record above stands.
- **Post-Phase-4 (pre-Phase-5).**

  **Built (spec-completeness pass — `review target=spec`):**
  - `agents/reviewer.md`'s `target` enum gains `spec` — a bounded pre-plan set (SPEC/INTENT/ASSUMPTIONS/CONSTITUTION/this feature's ROADMAP-row Boundary; no PLAN, no code, no RESEARCH) hunting the AC a frozen SPEC implies but never requires, via spec's own taxonomy plus a free adversarial pass (empty states, deletion/undo, permission boundaries, limits, each happy path's unhappy path); noise-suppressed against an existing AC (checked first), an `## Out of scope` entry, an ASSUMPTIONS entry, or a settled INTENT Q/D — capped ≤7, most-severe first.
  - Drive's new **step 2b** (after 2a, no `.done` marker, no resume entry — skips outright on any resume entry at plan-or-later; skips on a bug-lane INTENT since a bug SPEC's deliberate single `AC-1` must not collect completeness noise): attended surfaces findings via AskUserQuestion (adopt-all/pick/none, recommendation-first) and re-specs adopted findings through spec's new **add-only** rule (each lands as a new `AC-N`, never Replace, no revise-vs-replace prompt, 2b itself not re-run that pass); autonomous never stops.
  - **Autonomous-only negative-ASSUMPTIONS conduit** — under a bare `auto` token the reviewer appends each unadopted finding to ASSUMPTIONS.md as a lint-conforming negative assumption (numbered above the highest used `A<N>`; formalizes to `## Out of scope`, never an `AC-N` — spec's step-4 sweep and its Inputs read are bound to the same rule), the only shape that survives REVIEW.md's latest-write-wins past the plan seam; attended runs write nothing.
  - Consumer guards: `scripts/replan-decision.mjs`'s parser and the planner's re-plan read both key off the `REVIEW.md` header's `target=` — an explicit non-`plan` target reads as `no-review` (identical to absence); a missing/unparseable header still counts as `plan` (fails toward the loop) — so a spec-completeness pass never masquerades as a plan-review finding.
  - GI-23 proven live headless.

  **Built (GSD adopt arm + Spec Kit `--timestamp` rider):**
  - `adopt`'s marker table gains GSD-Core (`.planning/ROADMAP.md` with a parseable `## Phases` roster; both markers present → attended asks, headless stops-and-surfaces); enumeration is **roster-only, never dirs** — section-agnostic `### Phase <N>` block extraction terminated at the next `^#{1,3} ` heading or EOF (`## Backlog` excluded), decimal phases ordinary, a block-less roster member skipped-with-note.
  - Per-slug seeds compose `specs/<slug>/IMPORT.md` `## Source` with a `source ACs: <CAT>-<NN>, …` roster line (requirement bullets selected by bullet-start anchor, v1-only, cross-checked against `REQUIREMENTS.md`'s Traceability table) — the new `IMPORT.md` contract precedence rule that spec's `## AC mapping` derivation, its write site, and the re-import withdrawal sweep all read.
  - Headless: the GSD arm's checkbox-derived pending subset **proceeds** (the Spec Kit N>1 stop is that arm's own invariant, unchanged); collisions, both-marker ambiguity, and a source-identity flag (an edited-source re-run naming an already-imported phase/spec — both arms) still stop.
  - Spec Kit's `--timestamp`-mode dirs (`^\d{8}-\d{6}-`) move from skipped to imported, stripped to the bare slug.
  - GI-24 proven live headless.

  **Built (history-rework guard — doctor):**
  - `scripts/doctor-scan.mjs` gains `rewrittenTddHistory`: for the scanned slug, fires only inside
    the in-flight window (`plan.done` present, swept by ship in both retention modes, re-dropped on
    every re-drive route) on a repo-unique `[tdd]` PLAN scope (tdd-gate's own repo-wide exactly-one
    sweep, cwd-parameterized, not a slug-scoped lookup) whose newest `feat(<scope>)` commit has no
    surviving `test(<scope>)` commit OLDER than it — none was committed before it in history —
    making doctor's coverage exactly equal tdd-gate's own enforcement surface, never wider.
  - **WARN posture**: ISSUES in both `attended` and `auto`, never `BLOCK` (the `staleLearnDocs`
    shape) — the attended surface + report are the audience, verify's TDD-commit hard-fail stays
    the actual gate.
  - Two documented limitation classes, both advisory-only: an unbounded `git log` range false-alarms
    or misses depending on direction (shares a `DEFERRED(Phase 5)` baseRef fix with tdd-gate's own
    recorded gap); a scope shared by more than one task is ambiguous and not evaluated, same as
    tdd-gate's own allow.
  - `scripts/doctor-scan.test.mjs` rows (a)–(i) prove intact/destroyed/reordered/standard-only/
    idle/absent-PLAN/mid-implement/shared-scope/sibling-PLAN cases, incl. the both-modes
    never-BLOCK assertion — no live GI needed, a pure script feature.

  **Built (constitution principle-seeding — adopt):**
  - `adopt` gains **Step 7 — seed constitution principles (attended)** (the stop renumbers to
    Step 8): per arm, reads a NEW foreign-file source (Spec Kit's `.specify/memory/constitution.md`,
    whatever's there; GSD's `.planning/PROJECT.md` `## Constraints` bullets if that section exists)
    and re-authors each candidate into a one-line testable discipline, skipping near-duplicates of
    existing principles.
  - **Attended-only** — one `AskUserQuestion` round, confirm/edit/drop per principle; headless runs
    skip the step with a summary note naming the source doc. `.devloop/CONSTITUTION.md` absent →
    skip-with-note (adopt never creates it, same leaf rule as ROADMAP).
  - **The retention fence**: a re-authored line must not match the byte-pinned `Process docs: keep`
    grep (`skills/ship/SKILL.md:147`, `skills/drive/SKILL.md:652`) unless the user explicitly
    confirms the directive with its mechanical effect named in the offer.
  - Confirmed lines append to the numbered list under a guarded commit
    (`chore(adopt): seed constitution principles`) with snapshot-delta restore on abort (learn's
    single-file rule).
  - **Three-writer roster**: `skills/init/references/CONSTITUTION.md` now names all three — init
    creates; learn merges evidence-backed proposals; adopt appends attended-confirmed seeded
    principles. Create stays init-only.
  - GI-25 proven live headless: a headless `/devloop:adopt` over a GSD fixture with a
    `## Constraints`-bearing PROJECT.md ran the normal pending-set import, left
    `.devloop/CONSTITUTION.md` byte-identical with no seed commit, and reported the step-7
    skip note naming the foreign doc and its candidate bullets.
- **Phase 5 — Hardening.**
  - Readonly-paths + invariant hooks.
  - Ship idempotency.
  - Worktree isolation.
  - Doc-hygiene doctor.
  - Model/cost config + kill switch.
  - Review-packet cost optimization (pre-generate the diff+metadata packet reviewers consume; merge overlapping reviewer roles).
  - **De-shell the skills** — devloop currently requires Git Bash on Windows *only because the skills assume bash*. The machinery (`hooks/`, `scripts/`) is already shell-free Node; the *skills* still issue POSIX utilities via Claude Code's Bash tool: `date -u | node atomic-write.mjs` ×8 (shells out to `date` just to feed Node), `rm -f`/`mkdir -p`/`command -v` with trivial Node equivalents, and `grep`/`sed` section-matching. **Concrete payoff, not just tidiness:** Claude Code's Bash tool wraps an existing shell and on native Windows *falls back to PowerShell* when Git Bash/WSL is absent (per code.claude.com/docs setup), under which every one of those POSIX commands breaks. Move them into Node (self-timestamp in `atomic-write.mjs`; tiny helpers or `node -e` for fs/PATH; a `section-match.mjs` for the `grep`/`sed` blocks) and devloop runs under PowerShell too, dropping the Windows Git-Bash requirement. (Not multi-runtime à la spec-kit: Node is already cross-platform, so bash/ps1/python variants would be N× maintenance for zero gain — the value spec-kit chases with three languages, devloop gets with one.)
