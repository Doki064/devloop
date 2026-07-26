# devloop

A Claude Code plugin that automates a **spec-driven, test-driven** software lifecycle — from a feature idea to a shipped PR — designed to run **autonomously** on your projects, at high quality.

## Pipeline
Per feature: `discuss → research → SPEC → plan → implement → verify → ship`, with a cross-cutting `doctor` and an advisory `review` lane.

The `discuss`/`research` front-end is **uncertainty-gated** — skipped when intent is already clear. The `SPEC → ship` core always runs. A driver sequences the whole pipeline autonomously, and each stage is also runnable on its own.

Key ideas:
- **The SPEC is a falsifiable contract** — every criterion maps to a test.
- **A defense-in-depth TDD gate** — test-before-feat, enforced in the implement procedure, the verifier, and a commit hook.
- **A bounded working set** — quality doesn't degrade as the project grows.
- **Scoped re-entry** — blast-radius re-gating plus traceability, so a requirements change re-runs only what it affects.

Spec-Kit-grade rigor without Spec-Kit's rigidity.

## Status
Early development, built in phases — see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

**Phases 1–3.5 complete:**
- **Core SDD-TDD loop** — the `spec` → `ship` stages, advisory `review` lane, and tag-aware TDD commit hook.
- **Orchestration** — the `drive` orchestrator (`/devloop:drive <feature>`), self-heal, resume-from-artifacts, the `doctor` health check, and the plan-review→re-plan loop.
- **Uncertainty-gated front-end** — `discuss`/`research` with blast-radius re-gating (`REGATE`), wired through the driver.
- **Modernization + hardening batch** — artifact-contract split, reverse-trace audit, plan-exit coverage lint, heal-exhaustion escalation, and research spikes.

Next: Phase 4 (brownfield + multi-feature).

## Requirements
- **`git`, `node`, and the [`gh` CLI](https://cli.github.com/)** — ship uses `gh` to open the PR.
- **A POSIX shell on Windows** — [Git for Windows](https://git-scm.com/downloads/win) (Git Bash) or WSL. The pipeline skills issue POSIX commands (`date -u`, `sed`, `grep`, `rm -f`, `mkdir -p`); [without one, Claude Code falls back to PowerShell](https://code.claude.com/docs/en/setup#set-up-on-windows), where they fail.

The commit hooks and gate scripts (`hooks/`, `scripts/`) are cross-platform Node — no shell or `jq` dependency, so they run regardless. (De-shelling the skills is Phase-5 work.)

## Try it locally
```
claude --plugin-dir .
```
Drive a feature with `/devloop:drive <feature>`; run any stage on its own with `/devloop:<stage> <feature>`.

## License
MIT
