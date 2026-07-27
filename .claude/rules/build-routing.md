# Build routing — model-tiered delegation while developing devloop

Dev tooling for **building devloop itself**, not a product feature. Route each task to the cheapest
role + effort that reliably completes it; the model/effort **pin is deterministic once dispatched** —
*whether* to delegate is the judgment this doc guides.

> Separate from devloop's *product* model-routing (Phase 5, dev-local `.claude/PHASES.local.md`) — this lives in
> `.claude/` + `docs/methodology/` and ships with nothing.

## The decision rule (do / don't delegate)
- Delegate for concrete gain — a cheaper model reliably suffices, the subwork would flood the parent's
  context, or tasks can run in parallel.
- **Don't** delegate a trivial, known-target one-liner the parent finishes in a couple of tool calls —
  dispatch overhead outweighs the saving. Just do it inline.
- **One subagent per task.** Trust its cited findings — don't re-derive what it already reported.
- **Briefs are hypotheses.** A dispatched writer/builder must verify brief-stated "facts" against the
  bytes and is explicitly licensed to contradict the brief (with evidence) rather than transcribe it —
  the Phase-4 doc round's only fiction (`bug:` as required syntax) came from the brief, and the agent
  that checked the bytes caught it. Require per-claim `file:line` cites + a flags section for anything
  unverifiable.
- **After an abnormal batch termination** (session limit, kill), enumerate what each agent actually
  landed on disk (`git status`/diff per target file) before re-dispatching — a dead agent may have
  completed part of its edit list, and a blind re-run double-applies or conflicts.

## Task → agent → tier
| Task shape | Route to | model / effort |
|---|---|---|
| Locate / trace code, gather contracts (read-only) | `dev-scout` | sonnet / medium |
| Very broad multi-location fan-out search | `Explore` (built-in) | — |
| Mechanical, well-specified 1–2 file edit | `dev-quick` | haiku / low |
| Multi-file change + tests, needs reasoning | `dev-impl` | sonnet / high |
| Spec / plan / design / architecture / heavy reasoning | **parent** | opus |
| Code review of a change | `pr-review-toolkit:code-reviewer` or parent | opus (top tier) |
| Doc authoring against the shipped bytes (consumer docs, contracts) | `general-purpose` | opus for synthesis-heavy, sonnet for mechanical |
| Fresh-context review / grading of produced work | `general-purpose` — **never the agent that produced it**; a NEW agent per fold | opus for judgment-heavy, sonnet for checklist grading |
| Commit / push | `commit-commands` skills / parent | — |

Tiers are tunable — bump an agent's `model:`/`effort:` in `.claude/agents/` if it under-performs.
