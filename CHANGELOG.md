# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

0.1.0 (the manifest version) is unpublished — this section becomes its notes at first release.

### Added

**Core pipeline**
- Spec-driven, test-driven feature pipeline — `discuss → research → spec → plan → implement → verify → ship` — with a cross-cutting `doctor` health check and an advisory `review` lane.
- `/devloop:drive <feature>` orchestrator sequences the whole pipeline autonomously; any stage is also runnable on its own with `/devloop:<stage> <feature>`.
- Self-heal loop and resume-from-artifacts, so an interrupted or failed run picks back up where it left off instead of restarting.
- Uncertainty-gated `discuss`/`research` front-end — skipped automatically when intent is already clear.
- Blast-radius re-gating: a mid-pipeline requirements change re-runs only the stages it affects, not the whole pipeline.
- Plan-review → re-plan loop, plan-exit acceptance-criteria coverage lint, and a reverse-trace audit that catches code contradicting the spec and flags unrequested scope creep.
- Spec-completeness review (`review target=spec`) — an advisory pre-plan pass hunting the acceptance criterion a frozen SPEC implies but never states; autonomous runs record unadopted findings as durable assumptions instead of silently dropping them.

**Brownfield and multi-feature support**
- `/devloop:init` bootstrap — classifies a repo as greenfield or brownfield and scaffolds project tracking docs (ROADMAP, CONSTITUTION) without ever clobbering existing files.
- `/devloop:learn` — a brownfield onboarding pass that generates reference docs describing the existing codebase for the pipeline to consult, with staleness detection surfaced by `doctor`.
- Cross-feature memory — completed features are archived on ship, tracked through a project ROADMAP (planned → active → shipped), and shipping the same feature twice is caught and stopped.
- Bug-report lane — `discuss` triages an incoming bug report, stops early on an invalid or low-confidence report, and otherwise routes it through the same spec-driven pipeline as a feature request.
- Import external feature specs — `/devloop:drive <feature> --from <path>` (or standalone `discuss`) imports a feature spec written outside devloop, re-authors it into devloop's falsifiable spec format with a requirement-coverage table, and stops if a requirement was narrowed or can't be satisfied in this repo. Re-running with `--from` again re-imports a revised source.
- Feature decomposition — a standalone `/devloop:decompose` splits an oversized feature spec into multiple independently-drivable slices.
- Framework adoption — a standalone `/devloop:adopt` detects an existing [Spec Kit](https://github.com/github/spec-kit) project (including its `--timestamp` layout) or a GSD-Core `.planning/ROADMAP.md` phase roster and imports its specs/phases into devloop's pipeline; attended runs can also seed `.devloop/CONSTITUTION.md` with principles re-authored from the source's own constitution-like doc, confirmed one at a time.
- A committed `.devloop/` project home — the ROADMAP and project constitution live as ordinary tracked files, while all machine-only bookkeeping (progress markers, resume pointers, snapshots) is fenced off in a gitignored state directory.

**Task-id continuity (Phase 4.5)**
- Task-id revision contract — task IDs (`T<N>`) are stable across re-plans: surviving tasks keep their id and scope token unchanged; dropped tasks retire into a `## Retired tasks` ledger (append-only, never pruned); new tasks are numbered above the highest id ever used (scanning both live tasks and retired entries). Scope is the identity anchor — re-binding an id to a different scope, or removing a scope from a scoped id, violates the contract. Retirement is terminal.
- Mechanical task-id continuity gate at the plan seam — the stage-2b plan-verify step now runs a lint gate (stage=plan) before continuing: it compares the new PLAN against the last-passed baseline (stored in `.devloop/state/<slug>.plan.snap`) and surfaces id/scope violations as self-repairing discovery lines. The gate loops once (bounded): if the repair re-plan surfaces a spec-invalidating discovery instead, it routes to the global re-gate rather than re-running the lint. ⚠ **Behavior change:** `deps=[...]` citations to non-existent tasks now block at the plan gate — previously this was an unenforced promise in the PLAN schema. ⚠ **Behavior change:** removing a task's `scope=` under the same id now blocks — adopt the new id or retire the old one and mint fresh. ⚠ **Scope:** features with no `INTENT.md` (all-Clear triage verdict) skip mechanical T-id enforcement entirely — they receive neither lint-gate checking nor the snapshot. ⚠ **First-time gating:** the gate runs the full stage=plan lint, so coverage queries, dangling-cover references, and D-join violations become mechanically gating at the plan seam for the first time (the plan skill's own self-check may never have executed: it has no allowed-tools in standalone runs, so this is a wiring change, not a new rule).
- VERIFY evidence extension — plan-stage evidence rows now cite the task id (`T<N>`) and its scope (if present), for alignment with task continuity tracking.
