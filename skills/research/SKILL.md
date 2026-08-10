---
name: research
description: This skill should be used when the user wants to answer a devloop feature's open research questions before speccing — when they say "research this feature", "run research", "answer the open questions", "resolve the research questions", or after discuss leaves route=research questions in specs/<slug>/INTENT.md. Dispatches researcher agents (parallel when questions are independent) and merges their findings into specs/<slug>/RESEARCH.md; unanswered questions become named risks for spec.
argument-hint: "<feature-name>"
allowed-tools:
  - Read
  - Write
  - Glob
  - Bash
  - PowerShell
  - Task
---

# research — answer the ledger's research questions, bounded

This is a **thin** stage: the token-heavy investigation happens in `researcher` agents; this
context only partitions questions, merges returned findings, and self-checks. Research is
**bounded by the ledger** — it answers the INTENT questions routed to research, nothing else; a
finding no question asked for is a defect, not a bonus.

<!-- Fan-out lives HERE, not in the agent, and this skill (not the agent) writes RESEARCH.md — a
     deliberate deviation from the planner/verifier pattern (agent writes the artifact): nested
     agent dispatch is not portable across harnesses (consumer subagent contexts verifiably drop
     tools — a live AskUserQuestion probe), and parallel researchers writing one file would
     clobber each other. The skill is the single merge point; context hygiene is preserved where
     it matters — only schema-shaped lines return from the agents. -->

## Process

1. The feature name is `$ARGUMENTS` (slash-invoked) or inferred from the conversation / asked when
   empty (model-invoked). **Slugify** it (lowercase, hyphens) → `<slug>` — never `active`,
   `heal-active`, `stage-active`, or `kill` (reserved machine-state slugs); a collision suffixes `-feature`.

   **Resolve the feature root.** Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/feature-root.mjs" <slug>`
   once, right after slugifying: its printed stdout is `<FR>`, an absolute path to a registered
   worktree; empty output means the feature is in-tree (`<FR>` = the repo root — today's paths,
   unqualified; this is what resolves on a fresh drive, since research runs at drive's step 0b,
   before step 1 creates the worktree); exit code 2 means the directory exists but isn't a
   registered worktree — stop and surface `feature-root.mjs`'s own message rather than guessing a
   root. Every `specs/<slug>/…` path below is `<FR>/…` when FR resolved to a worktree.
   `.devloop/state/` reads and `config-get` calls are never FR-seated; they stay at the repo root
   regardless.

2. **Check the precondition.** Confirm `<FR>/specs/<slug>/INTENT.md` exists. If it does not, stop:
   with no question ledger there is nothing bounded to research — tell the user to run
   `/devloop:discuss <feature-name>` first (or `/devloop:spec <feature-name>` when intent is
   already clear).

3. **Collect the open questions.** Read INTENT's `## Questions` and take those with
   `route=research`. If `<FR>/specs/<slug>/RESEARCH.md` already exists, drop the questions already
   present in its Findings or Unanswered — re-invocation **enriches, never clobbers**: existing
   lines are never rewritten or renumbered. Zero questions remaining → report "research complete
   — proceed to spec" and go to the Handoff; the no-op is the good case.

4. **Decide the mode once**, before any dispatch: **brownfield** when the target project
   contains source the feature could integrate with (code files outside `specs/`, `docs/`,
   `.devloop/`, and plugin/config state); else **greenfield**. One decision for the whole run —
   parallel researchers must not disagree in one header.

5. **Dispatch researcher agents** via Task. First run `node
   "${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs" researcher` **once**, before any dispatch — a
   printed value becomes the `model` parameter on **every** parallel researcher's Task call; empty
   output means omit `model` on all of them (never pass a literal `inherit`). Also run `node
   "${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs" --behavior spikes` **once**, before any dispatch —
   literal `off` → tell every dispatched researcher to run no worktree feasibility spike; a question
   that would otherwise need one comes back as an UNANSWERED line with its risk instead of a
   spike-backed finding (the agent's own no-usable-evidence path — no worktree, no code run).
   Anything else → dispatch as written, spikes allowed per the agent's own contract. With ≤2
   remaining questions, or interdependent
   ones, dispatch ONE researcher carrying all of them. With more that are independent, cluster
   by topic/`affects=` and dispatch one researcher per cluster **in a single message** so they
   run in parallel. Pass each researcher: the `<slug>`, the mode, its assigned question lines
   verbatim, the INTENT `## Goal` for context, the no-spike instruction when `spikes` is `off`, and
   `feature-root=<FR>` (omit the parameter entirely when FR is empty/in-tree).
   Researchers **return** schema-shaped FINDINGS,
   EVIDENCE-AGAINST, and UNANSWERED lines (a finding may be a throwaway-spike verdict); they do not
   write files.

6. **Merge into `<FR>/specs/<slug>/RESEARCH.md`** per the exact schema in
   `${CLAUDE_PLUGIN_ROOT}/skills/research/references/RESEARCH.md` (the single
   source of truth for the format, including the source-goes-last ` — ` rule). Create the file
   with its `(mode=…)` header and all three sections when absent; otherwise insert new lines
   **section-targeted** — findings at the end of `## Findings`, evidence-against at the end of
   `## Evidence Against`, unanswered at the end of `## Unanswered` — never a bare append at
   end-of-file.

7. **Self-check after every write:**
   `node ${CLAUDE_PLUGIN_ROOT}/scripts/intent-lint.mjs <FR>/specs/<slug>/INTENT.md stage=research` —
   exit 0, or fix the printed violations and re-run before moving on. A coverage violation (an
   assigned question in neither section) means a researcher returned nothing for it: re-dispatch
   that question once; if it still comes back empty, record the question under `## Unanswered`
   with the downstream risk derived from its `affects=`.

## Handoff

State the next step: `/devloop:spec <feature-name>` (or continue via the driver). Summarize the
findings with their confidence tags — **Unanswered risks first** — and the mode used. Standalone
only (skip under the driver): tell the user to run `/clear` (or start a new session) for fresh
context before running spec.
