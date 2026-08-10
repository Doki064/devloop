# devloop — Architecture

The design reference for devloop. This is a read-on-demand reference doc (denser than CLAUDE.md by design). Read it before changing pipeline stages, gates, agents, or layout.

## Positioning
devloop takes **Spec Kit's spec-as-contract rigor** but rejects its **linear rigidity**, and is deliberately leaner than gsd (whose doc-sprawl and verifier-context-loss we avoid).

- **Spec Kit** is rigid because it lacks traceability + re-gating, so a requirements change regenerates plan→tasks→implement from the top.
- **gsd** is flexible but partly via ad-hoc deviation handling, where quality leaks.

**devloop's flexibility = scoped re-entry, not loosened rigor:** blast-radius re-gating + contract-down/evidence-up traceability + bounded working set mean a change re-runs only what it affects. The SPEC contract is the invariant; the re-run scope is what flexes.

**Scope boundary — bulk migration/modernization is out of scope.** Anthropic's `code-migration-kit-with-claude-code` and official `code-modernization` plugin cover it end-to-end; devloop's seam is `adopt` importing their discovery artifacts as planned ROADMAP rows + IMPORT seeds (marker in `skills/adopt/SKILL.md`). Anthropic's 2026 guidance (dynamic-workflows doc, code-migration and large-codebases posts) independently converges on devloop's core: disk-derived resume, bounded context, mechanical verification + adversarial review.

## Pipeline
Per feature: `discuss → research → spec → plan → implement → verify → ship`, with cross-cutting `doctor` (pipeline health) and advisory `review` (quality). `discuss`/`research` are **uncertainty-gated** (skip when intent is clear); `spec → ship` always runs. A **driver** sequences it autonomously; each stage is also runnable standalone (`/devloop:drive <feature>` vs `/devloop:<stage> <feature>`).

| Stage | Kind | Notes |
|---|---|---|
| discuss | skill (inline) | Interactive Q&A; degrades to autonomous (self-Q&A, records ASSUMPTIONS). Appends Answers to the triage-seeded INTENT (triage emits the open-questions ledger). |
| research | skill→agent | Isolated, may fan out parallel researchers. Mode-aware (greenfield=external; brownfield=+internal). Bounded by open-questions; unanswered→named risks. |
| spec | skill (inline) | Convergent. DURABLE SPEC.md: mechanically-checkable criteria (Truths/Artifacts/Links) with criterion IDs. |
| plan | skill→agent | SPEC.md → tasks tagged `tdd|standard`, scope-token, `[P]` parallel marker, deps. Each task fits **one context window** (coherence-cliff law). |
| implement | skill→agent | Per-task; TDD tasks do RED `test(scope)` → GREEN `feat(scope)` → optional REFACTOR. Runs at the feature root (principle 10). Comprehension-first (query code-graph before writing). |
| verify | skill→agent | **Reasoning-blind**: judges artifacts + real test output + git log, never the implementer's narrative. Parameterized (plan-verify=goal-backward; impl-verify=run tests + TDD-commit check). |
| ship | skill (inline, `disable-model-invocation:true`) | Push branch + open PR **only** — never auto-merge/force-push/push-to-default. PR = the human checkpoint. Idempotent. |
| doctor | skill→agent | Pipeline-health diagnostic (distinct from verify): artifact consistency, staleness/drift, stage coherence, git hygiene. Report + optional `--fix`. On-demand + auto pre-resume. |
| review | skill→agent | Advisory quality lane (reads & judges — the inverse of verify). Parameterized `target=plan\|impl\|spec` (spec = a pre-plan completeness audit hunting the AC a frozen SPEC never requires, advisory). plan-review at the plan→implement seam; impl-review on-demand pre-ship. Findings only, never gates. |

**Agents are FUNCTIONAL** (researcher/planner/implementer/verifier/doctor/reviewer), not a persona team — role expertise as concrete in-prompt directives (persona prompting gives no accuracy gain; wins come from task-decomposition + structured artifact handoffs).

## Core principles
1. **Spec = contract.** Every criterion falsifiable and **maps to a test**; verify flags unmapped criteria. Untestable → explicit lower-confidence tier / human checkpoint (named holes, not silent). Implementer uncertainty is a named hole too: `TODO(devloop): <reason>` at the code site, swept by verify into MANUAL rows (deferred to Phase 6).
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
9. **Model tiering.** Opt-in per-repo config (`.devloop/CONFIG.md`) sets a per-invocation model pin for
   each of the seven agent-dispatched stages (research, plan, implement, verify, doctor, review, learn)
   — each skill's dispatch site consults `scripts/config-get.mjs` first. This reaches only those seven:
   inline stages (discuss, spec, ship, drive itself) have no dispatch call to pin and always run at the
   session model, and the `CLAUDE_CODE_SUBAGENT_MODEL` env var, when set, outranks the config regardless
   of the table's value. Tiering guidance lives only in `skills/init/references/CONFIG.md`.
   <!-- DEFERRED(Phase 6): devloop-native advisor — a consultant agent devloop dispatches itself at
   its own gate points (plan finalization, heal escalation, pre-ship), model set by a CONFIG.md row,
   fed a distilled artifact packet per principle 3 rather than a full transcript. Owning it removes
   the dependency on Claude Code's experimental advisor (Anthropic-API-only, model-driven timing,
   no per-agent surface): devloop controls when, on any provider, per repo. -->.
10. **Workspace mode.** The pipeline works a feature in a **per-feature git worktree**
    (`.devloop/worktrees/<slug>/`, the *feature root*), not the user's checkout — the user's tree,
    branch, and uncommitted work are never the pipeline's business. State splits by owner: machine +
    operator state (`.devloop/state/`, `.devloop/archive/`, `.devloop/CONFIG.md`) stays at the repo
    root always; feature state (`specs/<slug>/`, the per-feature durable edits) rides the branch at
    the feature root. Gates and doctor resolve their evidence seat from that machine state
    (`scripts/feature-root.mjs`), **never from the command string they inspect** — a command can lie
    about its root, machine state cannot — and an unresolvable seat denies rather than guessing one.
    The `worktree` config row selects a **workspace mode**, not a policy: each mode's gates are fixed
    and neither value weakens one (why it passes the safe-direction rule despite `off` reducing
    isolation).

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
- **Workflows = enhancement layer** (surface choice per phase). A plugin-shipped dynamic workflow (`workflows/`, `/devloop:<name>`) may carry a stage's fan-out as deterministic script — the gates-in-scripts principle applied to orchestration — but only over a surface whose skill/agent path already works, so an environment without workflows (older CC, org-disabled) degrades to that path at zero dual-maintenance.
- **Resume = derive from artifacts** (no global journal). **Atomic writes** (temp-same-dir → fsync file → rename → fsync dir; write-once) + per-stage rename-last `.done` marker. **Implement resumes per-task from git** even on context-limit — proven live, zero tasks re-done. A PreCompact checklist flush was considered and dropped: a second per-task record beside git is drift bait. **Dirty tree** → doctor preserves (never discards), surfaces attended, fail-closed unattended.

## Bootstrap (greenfield vs brownfield)
Auto-detect is **greenfield-vs-brownfield only**. Stack/config/test-command detection is **brownfield-only** (they only exist to detect there). `/devloop:init` (or driver auto-runs on un-bootstrapped repo).
- **Greenfield:** scaffold only (ROADMAP + thin forward-looking CONSTITUTION); stack chosen in spec/plan; test command established at first implement, then recorded.
- **Brownfield:**
  - Refreshable LEARN pass (drift-stamped, incremental) → read-on-demand reference docs (not constitution bulk).
  - Code-graph via codebase-memory-mcp for reuse/impact discovery (degrade to grep/read).
  - Respect/augment existing CLAUDE.md: never clobber; enforce guideline as discipline, never append as text; doctor flags and names the refactor, report-only (it holds no edit tools). Stewardship stays **attended-only**: learn/doctor may *propose* a lean root or layered subdir CLAUDE.md and flag review-cadence staleness — the user applies; auto mode reports only (Phase 6).

## Disk layout
- **Naming.** UPPERCASE artifact names (ROADMAP/CONSTITUTION/SPEC/PLAN/INTENT/RESEARCH/VERIFY/REVIEW/ASSUMPTIONS.md, plus reserved PROGRESS.md — unbuilt, see ARTIFACTS.md); CLAUDE.md/README.md fixed; hidden markers lowercase.
- **Placement.** HYBRID metadata (human docs under `specs/<slug>/`, at the working tree's root — the feature root, principle 10; machine state under gitignored `.devloop/state/`, always at the repo root). SEPARATE `CONSTITUTION.md`, CLAUDE.md points to it.
- **`.devloop/` namespace.** `.devloop/` is devloop's committed namespace (the Spec Kit `.specify/` analogue): `.devloop/ROADMAP.md`, `.devloop/CONSTITUTION.md`, and `.devloop/CONFIG.md` are committed durables; everything else under `.devloop/` — `state/` (flat one-shots, per-slug `<slug>/<stage>.done` marker dirs, `<slug>.plan.snap` lint-baseline snapshots), `archive/`, and `worktrees/<slug>/` (the per-feature feature root, principle 10) — is gitignored machine state.

**Plugin repo** (will also carry per-project artifacts — dogfooding):
```
.claude-plugin/plugin.json · CLAUDE.md (router→docs/) · docs/ (per prune-test)
skills/ drive + spec|ship (inline) + plan|implement|verify|doctor|review (thin→agent) + discuss|research + init|learn|decompose|adopt
        each: SKILL.md
agents/ planner|implementer|verifier|doctor|reviewer.md + researcher.md + learner.md
hooks/ hooks.json + scripts/ (tdd-gate, heal-guard, stage-guard, kill-switch)
scripts/ deterministic gate checks + tests (atomic-write, doctor-scan, replan-decision, intent-lint, roadmap-lint, learn-stale)
```
**Per-target-project:** `CLAUDE.md · src/+tests/ · docs/ · .devloop/ROADMAP.md (lean index: slug·status·goal·risk·depends[]·Boundary) · .devloop/CONSTITUTION.md · .devloop/CONFIG.md · .devloop/state/ (active, heal-active, stage-active, one-shots, <slug>/<stage>.done, <slug>.plan.snap, <slug>.base — gitignored) · .devloop/archive/ (gitignored) · .devloop/worktrees/<slug>/ (gitignored — the feature root; specs/<slug>/ is written there in worktree mode) · specs/<slug>/ (SPEC/IMPORT durable · PLAN · INTENT/RESEARCH/VERIFY/REVIEW/ASSUMPTIONS ephemeral, no <stage>.done)`

Durability: DURABLE (accumulates) = SPEC + IMPORT + ROADMAP + CONSTITUTION + CONFIG. EPHEMERAL (archive on ship) = INTENT/RESEARCH/PLAN/VERIFY/REVIEW/ASSUMPTIONS. DERIVED (regen) = trace matrix; PROGRESS is reserved but deliberately unbuilt (no consumer — see ARTIFACTS.md). Every project (devloop included) has CLAUDE.md → docs/ created on-demand per prune test.

## Deferral markers (build-time convention)

A deferral is a `DEFERRED(Phase N):` marker at the change site — greppable, never a separate authored ledger (single source, no drift).

- **Two-way.** The introducing phase writes the marker; a phase is not done until `grep -rn "DEFERRED(Phase <N>)"` for its own number returns nothing unresolved — each match is implemented, or explicitly re-deferred with a *new* phase + reason.
- **Naming rules.** A marker **may** name the current phase — a legitimate later-slice deferral within it (e.g. the TDD hook deferred to a later Phase-1 slice), which the phase's own close-gate must clear. A marker naming an **already-completed** phase is drift, caught by the **phase close-gate grep** itself (`grep -rn "DEFERRED(Phase <N>)"`, run when closing a phase) — a build-time scaffold for developing devloop.
- **Product scope.** The product `doctor` stage does **not** carry a deferral-drift check: a driven user project has no `DEFERRED(Phase N)` markers (the product surfaces un-done work via verify's `MANUAL`/`BLOCK` rows, not phase markers), so this convention is **not** product runtime behavior.
