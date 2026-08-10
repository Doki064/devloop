---
name: learn
description: This skill should be used when the user wants devloop to comprehend an existing codebase and (re)generate its reference docs — when they say "learn this codebase", "refresh the reference docs", "run a learn pass", or invoke /devloop:learn. Dispatches a single learner agent that reads the repo (CLAUDE.md → code-graph if available → grep/read) and writes docs/learn/*.md (module map, conventions, test shape), then merges any evidence-cited principle proposals into .devloop/CONSTITUTION.md under skill-side authority and commits the pass. Repo-level (not per-feature), safe to invoke unconditionally — greenfield repos report a clean no-op.
argument-hint: "[auto]"
allowed-tools:
  - Read
  - Write
  - Edit
  - Glob
  - Grep
  - Bash
  - PowerShell
  - Task
  - AskUserQuestion
---

# learn — comprehend the repo, write the reference docs, enrich the constitution

Establish and refresh `docs/learn/*.md` — the read-on-demand reference docs (module map,
conventions, test shape) that spare planner/implementer a raw-source sweep every run — and enrich
`.devloop/CONSTITUTION.md` with evidence-cited principles the repo already enforces. learn is **repo-level,
run once then refreshed**, not a per-feature pipeline stage, so it writes **no `.done` marker**:
the presence of a **stamped** `docs/learn/*.md` file *is* the idempotency signal (first pass vs
refresh). The token-heavy comprehension lives in the `learner` agent (single dispatch, no
fan-out — one repo, one coherent picture); this skill owns preconditions, refresh scoping,
constitution authority, and the commit.

**Mode:** an `auto` token in the invocation (mirroring discuss/init's convention) selects
autonomous mode; token absent → interactive. Also autonomous when AskUserQuestion is absent from
the available tools (a call returns `No such tool available: AskUserQuestion`).

## Process

1. **Preconditions — fail closed, then stop clean on greenfield.**
   - **Not a git repo, or an unborn HEAD** (`git rev-parse --verify --quiet HEAD` fails) → report
     "nothing to learn — run `/devloop:init` first" and stop. learn reads history and commits;
     init owns repo creation — no `git init` here.
   - **`.devloop/CONSTITUTION.md` missing** → same report and stop. init is the file's
     creator; learn only enriches an existing one — the single-writer discipline carried from
     init's own scaffold.
   - **Production-source check** — the same stated rule as init's classification (own-artifacts
     exclusion): production source present → brownfield; `specs/`, `.devloop/`,
     `CLAUDE.md` never count as production source. **No production source
     (greenfield)** → report "greenfield — nothing to learn" and stop cleanly, writing nothing.
     This makes learn safe to invoke unconditionally.

2. **Per-file stamped ownership, then first-run vs refresh.** devloop owns exactly the
   `docs/learn/*.md` files whose **first line** carries the `devloop-learn` stamp (schema in
   `${CLAUDE_PLUGIN_ROOT}/skills/learn/references/LEARN.md`). A file under `docs/learn/` with no
   stamp is **foreign** — never written, never deleted, reported `kept <path> (foreign)`. A
   brownfield repo may legitimately already have its own `docs/learn/`; never-clobber outranks the
   regenerable rule below, which applies only to files the stamp proves are learn's.
   - **First run vs refresh** = presence of any **stamped** doc (detect: Glob `docs/learn/*.md`,
     a stamped doc's line 1 starts `<!-- devloop-learn:` — never a bare `learn-stale` exit-code
     read, whose 0 also means "no stamped docs"). Artifact presence is the idempotency signal,
     init's own convention — **no `learn.done`**; learn is repo-level, not a pipeline stage.
   - **Refresh**: run `node ${CLAUDE_PLUGIN_ROOT}/scripts/learn-stale.mjs`. It prints one line per
     stamped doc — `fresh <path>` or `stale(<reason>) <path> — <evidence>` (`reason` is
     `drift|uncommitted|no-stamp-parse|unknown-sha`) — and exits 0 (all fresh) or 1 (any stale).
     Exit 0 → report "up to date" and stop (a no-op refresh is the good case, writing nothing).
     Exit 1 → parse every `stale(...)` line into the stale-doc list (path, reason, evidence) that
     step 3 hands to the learner; `fresh` lines are left byte-untouched.

3. **Snapshot, then dispatch the learner agent.** First capture the pre-dispatch snapshot —
   `git status --porcelain -- docs/learn .devloop/CONSTITUTION.md` — step 6's revert baseline. Then
   run `node "${CLAUDE_PLUGIN_ROOT}/scripts/config-get.mjs" learner` — a printed value becomes the
   Task call's `model` parameter; empty output means omit `model` entirely (never pass a literal
   `inherit`). Then
   dispatch (Task) the `learner` agent, **once, no fan-out** (one repo, one coherent picture;
   parallel learners would re-read the same tree for no wall-clock win at agent-count cost), with:
   - **mode** — `first` (no stamped docs exist) or `refresh` (the stale-doc list + drift evidence
     from step 2);
   - the **classification evidence** from step 1 (what made the repo read brownfield);
   - the **current `.devloop/CONSTITUTION.md` text**.

4. **Constitution merge — skill-side authority.** The learner *returns* principle proposals
   (`PRINCIPLES:` lines per the agent's return schema); this skill is the sole writer of
   `.devloop/CONSTITUTION.md`. Hybrid-by-mode:
   - **Interactive** — AskUserQuestion, one round over the proposed principle set (confirm / edit /
     drop each); write what the user confirms.
   - **Autonomous** — apply **only** proposals carrying observed-enforcement evidence (a cited
     config, hook, CI step, or dominant convention — e.g. "conventional commits: commitlint config
     + 40-commit history", never a bare "the code should be typed"); notify the rest as suggestions
     in the report, unwritten.

   Append or edit only **learn's own lines** — never rewrite a user-authored principle. If
   `.devloop/CONSTITUTION.md` ends with init's old brownfield deferral comment — the HTML comment
   `<!-- brownfield LEARN pass + code-graph enrich this from the existing repo -->` (older init versions
   wrote it as the file's last line) — remove that line:
   ```
   node "${CLAUDE_PLUGIN_ROOT}/scripts/remove-line.mjs" .devloop/CONSTITUTION.md "<!-- brownfield LEARN pass + code-graph enrich this from the existing repo -->"
   ```
   This pass keeps the promise it deferred. "Not constitution bulk": principles stay one-line
   disciplines; anything descriptive belongs in the `docs/learn/` reference docs, never appended
   here as text.

   <!-- DEFERRED(Phase 6): attended-only CLAUDE.md stewardship — learn may additionally propose a lean root CLAUDE.md skeleton (pointing at docs/learn/ + CONSTITUTION); the user applies, learn never writes it. -->

5. **Commit — the invariant's fourth site (the commit-ownership rule).** Run
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path <doc> -m "chore(learn): <first pass|refresh> reference docs"`,
   repeating `--path <doc>` once per stamped doc the learner wrote/refreshed this pass, plus
   `--path .devloop/CONSTITUTION.md` when step 4 changed it — by path, **never** `-A`/`.` (a
   foreign `docs/learn/` file, or the user's own dirty tree, is never swept in). Exit 0 covers both
   committed and nothing-to-commit; nonzero = real git failure, stop and surface it. `chore` is
   tdd-gate-neutral by construction. Hybrid-by-mode: interactive confirms the commit; autonomous
   commits and notifies. Then report: docs written / refreshed / fresh-kept / kept-foreign,
   principles applied / suggested, the stamp SHA, and the next-step hint.

6. **Failure discipline — learn's outputs never linger uncommitted.** If the pass aborts anywhere
   after the step-3 snapshot (a learner error, a step-4 merge failure), revert **exactly the
   delta** against that snapshot — not a stamp-based cleanup: `git checkout --` every tracked file
   newly modified since it (`.devloop/CONSTITUTION.md` included — it is always tracked, init created it),
   then run
   ```
   node "${CLAUDE_PLUGIN_ROOT}/scripts/untracked-sweep.mjs" docs/learn
   ```
   to delete every untracked file that newly appeared under `docs/learn/`. Anything already dirty
   *before* dispatch is the user's — leave it untouched. Delta-not-stamp is deliberate: a buggy
   learner that writes an **unstamped** or foreign-named file would evade a stamp-based
   enumeration, and `.devloop/CONSTITUTION.md` carries no stamp at all — the snapshot delta is the one
   mechanism that closes both holes.

   **Why this matters (the own-outputs trap):** a modified/untracked `docs/learn/` or
   `.devloop/CONSTITUTION.md` left dirty is not doctor machine-noise (doctor ignores only untracked
   `.devloop/state/`/`.devloop/archive/`/`specs/` paths) — it would **BLOCK** the very next unattended resume. learn is the
   first precondition-window member allowed to *fail yet continue* the run (unlike init it cannot
   lean on fail-closed to stay clean), so restore-on-failure is what keeps that promise. A **hard
   interrupt** (context death — no cleanup runs at all) still self-heals without this step running:
   `learn-stale.mjs` rule 5 reads any dirty stamped doc as `stale(uncommitted)`, and drive's
   refresh trigger fires on that reason regardless of the `plan.done` gate (a gated trigger would
   otherwise strand a standalone-learn interrupt's leavings until a post-plan resume's doctor
   BLOCK) — so the next drive run re-dispatches this pass, whose step 5 commit sweeps the
   leavings, and drive orders learn before the pre-resume doctor so the sweep lands first.
   Commit-or-restore is the invariant this step and step 5 jointly hold.

## Handoff

State the next step: nothing downstream requires a manual follow-up (`docs/learn/*.md` is
read-on-demand by planner/implementer; refreshes are drive-triggered per staleness). Standalone
only (skip under the driver): tell the user the pass is done and `/devloop:drive <feature-name>`
(or any stage) will pick up the fresh docs automatically. Report exactly what step 5 reported —
docs written/refreshed/fresh-kept/kept-foreign, principles applied/suggested, the stamp SHA.
