# devloop — Claude Code plugin for an autonomous SDD-TDD pipeline

devloop runs a spec-driven, test-driven SDLC on *target* repos: `discuss → research → spec →
plan → implement → verify → ship`, plus a cross-cutting `doctor` and an advisory `review` lane,
orchestrated by `/devloop:drive <feature>`. This repo is the plugin itself — skills and agents
are prompt markdown; the only runtime code is `scripts/` and the two hooks.

## Commands

- Test (ALL EIGHT suites — six in `scripts/`, two in `hooks/scripts/`):
  `for f in scripts/*.test.mjs hooks/scripts/*.test.mjs; do node "$f"; done`
- Run/dev path: `claude --plugin-dir <this repo>` — deliberately no `marketplace.json` yet.
  Consumer-facing usage lives in `docs/USAGE.md`.

## Contract rules (violating these breaks the product, not just style)

- `${CLAUDE_PLUGIN_ROOT}/<subdir>/<file>` refs in skill, agent, AND hook bodies ARE substituted
  at load — verified against the binary; the official substitution table is incomplete, so don't
  "fix" these refs on its say-so. `${CLAUDE_SKILL_DIR}` is for a skill's *own* subdir only;
  neither is a Bash env var.
- Artifact formats are **writer-owned**: `skills/<stage>/references/<ARTIFACT>.md`, indexed by
  `docs/ARTIFACTS.md`. Reference the contract file; never re-inline a schema.
- Deterministic/must-happen rules → **hooks**, not prose.
- Author components with `plugin-dev` (its `skill-`/`agent-`/`hook-development` skills or
  `agent-creator`); validate with `plugin-validator`. Don't hand-roll these.
- Keep every doc lean (prune test: "would removing this line cause a mistake? if not, cut it").
  Point to files with plain paths, never eager `@`-imports.

## Docs (read on demand)

- `docs/ARCHITECTURE.md` — design rationale + the phased build roadmap (the canonical record of
  what's built). Read it before changing pipeline stages, gates, or the agent/skill layout.
- `docs/ARTIFACTS.md` — thin artifact → contract-file index.
- `docs/USAGE.md`, `docs/EXAMPLES.md`, `CHANGELOG.md` — consumer docs.
- Build methodology (dev tooling, not the shipped plugin): `docs/methodology/` playbooks, loaded
  via the `/plan-methodology`, `/review-methodology`, `/release-methodology` skills; the
  delegation routing rule is `.claude/rules/build-routing.md` (auto-loaded); model-tiered
  dev-agents live in `.claude/agents/`.
