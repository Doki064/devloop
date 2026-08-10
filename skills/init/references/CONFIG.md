# CONFIG.md — artifact contract

- **Purpose:** per-repo model tiering plus pipeline-behavior toggles, both opt-in. Skills call
  `node ${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs <agent-name>` before dispatching an agent, or
  `node ${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs --behavior <setting>` before branching on a
  toggle; either prints the raw configured value or nothing, always exit 0 (fail-open). For
  `--behavior`, a consumer branches **only** on the literal `off` (or a number, for the two budget
  settings) — empty output or anything else means today's default behavior. Absent file, missing
  section, missing row, empty cell, a literal `inherit`, or any unrecognized value all resolve to
  the default — the scaffold below ships fully inert.
- **Location:** `.devloop/CONFIG.md` · **Durability:** DURABLE.

```markdown
# Config

## Models

| agent | model |
|-------|-------|
| researcher | inherit |
| planner | inherit |
| implementer | inherit |
| verifier | inherit |
| doctor | inherit |
| reviewer | inherit |
| learner | inherit |

Tiering guidance: docs/USAGE.md in the devloop plugin.

## Behavior

| setting | value |
|---------|-------|
| heal | on |
| heal-replan | on |
| spikes | on |
| worktree | on |
| claude-md-line-budget | 200 |
| claude-md-import-budget | 5 |

Behavior guidance: docs/USAGE.md in the devloop plugin.
```

**Schema (Models):** exactly the seven product-agent rows above, in this order — no more, no
fewer. Each `model` cell is one of: a model alias (e.g. `opus`, `sonnet`), a full model ID, or the
literal `inherit`. No value validation — a bad model ID is the platform's problem to reject or
substitute, not this contract's.

**Tiering guidance** (per `docs/ARCHITECTURE.md` principle 9): top tier for rule-writers — text
other agents follow (planner) — and referees (verifier, reviewer, learner: learner writes back into
CONSTITUTION.md, a rule-writer's output). Lower tier for high-volume, well-specified fan-out
(researcher, implementer). `doctor` is a declared extension of the lower tier, not the referee
tier — it is reasoning-blind (artifact/git-log diagnostics only), so it doesn't need rule-writer
judgment despite sitting next to verify/review in the pipeline.

**Schema (Behavior):** exactly the six setting rows above, in this order — no more, no fewer.
Each `value` cell is `on`/`off` for the first four rows (`heal`, `heal-replan`, `spikes`, `worktree`), or a positive integer for the two budget
rows.

**Setting semantics:**
- `heal` (default `on`) — `off`: drive skips the self-heal loop entirely; a verify FAIL goes
  straight to the stop-and-surface Stop report.
- `heal-replan` (default `on`) — `off`: when self-heal escalates (cap exhaustion, or an immediate
  blocking discovery mid-heal), drive stops immediately instead of taking its one automatic
  plan-radius re-plan. Irrelevant when `heal` is `off`.
- `spikes` (default `on`) — `off`: research runs no worktree feasibility spikes; a
  spike-requiring question is recorded as unanswered → a named risk (the existing path for
  questions reading can't answer).
- `worktree` (default `on`) — `on`: the pipeline works each feature in a git worktree at
  `.devloop/worktrees/<slug>/`, leaving the user's checkout untouched; `off`: today's in-tree
  behavior — creation only, an existing worktree still wins resolution.
- `claude-md-line-budget` (default `200`) and `claude-md-import-budget` (default `5`) — doctor's
  `claudeMdBloat` advisory thresholds, consumed by `scripts/doctor-scan.mjs` directly, never by
  skill prose.

**Safe direction (a standing rule, both tables):** a configured value can never *extend* autonomy
past a gate that exists today. Every `Behavior` change is either autonomy-reducing (`off` narrows
the default path to a more conservative, more-human-facing one — never skips a mechanical gate,
grants an extra re-plan, or adds an auto-merge) or advisory-tuning (the two budget values only
retune an advisory threshold, never a gate).

**Activation:** the scaffold above is inert until a value cell is edited away from its default
(`inherit` for Models, `on`/`200`/`5` for Behavior). Activating either table means editing this
file and committing the edit — like ROADMAP.md and CONSTITUTION.md, it is a tracked durable, not
machine-local state.

**Writer discipline:** `init` creates the file, scaffolded all-default, same never-clobber posture
as the other durables. No stage flips a value; a human edits this file directly.

**Definition of Done:**
- [ ] Exactly the seven agent rows present in `## Models`, no extras, no renames.
- [ ] Every `model` cell is non-empty (`inherit` or a real value — never a blank cell).
- [ ] Exactly the six setting rows present in `## Behavior`, no extras, no renames.
- [ ] Every `value` cell is non-empty and matches its setting's type (`on`/`off`, or a positive
      integer for the two budget rows).
