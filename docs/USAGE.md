# Using devloop

How to run the pipeline on your own repo. For what devloop *is* and why it's built this way, see
[`../README.md`](../README.md) and [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Getting started

devloop is not on a marketplace yet — load it from a local checkout:

```
claude --plugin-dir /path/to/devloop
```

You need `git`, `node`, and the [`gh` CLI](https://cli.github.com/) (ship uses `gh` to open the PR).
No POSIX shell is required on Windows — see [`../README.md`](../README.md#requirements).

Then, in the repo you want to work on:

```
/devloop:init
```

init classifies the repo greenfield vs brownfield, scaffolds `.devloop/ROADMAP.md` and
`.devloop/CONSTITUTION.md`, adds three `.gitignore` lines, and commits the scaffold. Existing files are
never overwritten — an existing durable is left byte-untouched and reported "kept".

You can skip it: `/devloop:drive <feature>` bootstraps the repo itself when `HEAD` is unborn or either
durable is missing. On a brownfield repo, drive also runs a `learn` pass automatically before the
first feature.

## Driving a feature

```
/devloop:drive <feature>
```

One command runs `discuss → research → spec → plan → implement → verify` and stops at the ship
boundary. Two other entry forms:

| Form | What it does |
|---|---|
| `/devloop:drive <feature>` | The normal front door. |
| `/devloop:drive <feature> --from <path>` | Imports an external feature spec: the source is snapshotted into `specs/<slug>/IMPORT.md`, and the spec stage re-authors its acceptance criteria into devloop's own falsifiable form. Re-running with `--from` on an already-imported feature re-imports a *revised* source. |
| `/devloop:drive "fix this bug: <report>"` | A bug report — a stack trace, "X crashes", "fix this bug", or any description of behavior to correct. No flag or prefix is required; the front door recognizes it from the text and adds a read-only assessment before anything else runs. |

### What happens per stage

- **discuss** — triages what's unclear about the feature and records questions, answers, and
  assumptions. Skipped entirely when intent is already clear.
- **research** — runs only when discuss left questions it flagged as needing investigation.
- **spec** — writes `specs/<slug>/SPEC.md`, the falsifiable contract: every acceptance criterion is
  mechanically checkable. Mints or updates this feature's `.devloop/ROADMAP.md` row.
- **plan** — writes `specs/<slug>/PLAN.md`, traced task-by-task back to the acceptance criteria, then
  a coverage check and an advisory review run against it; findings feed a bounded re-plan loop.
- **implement** — works the plan test-first and commits each step.
- **verify** — grades the implementation against the SPEC from real test output and git history, not
  from any claim about what happened. A FAIL enters a self-heal loop (capped at 3 attempts) that can
  only change code — the SPEC and this feature's tests are frozen while it runs.

### Questions, or no questions

discuss and spec ask you things when they need to. When `AskUserQuestion` isn't available (a headless
or unattended run), discuss degrades to recording reversible defaults in `specs/<slug>/ASSUMPTIONS.md`
instead — and ship puts every one of those in the PR body for you to confirm, `[irreversible]` entries
first. spec instead carries anything still open into the SPEC as a `manual` criterion, which ship later
surfaces as the PR's `## Manual checks` checklist. An autonomous run's spec-completeness pass (`review
target=spec auto`, between spec and plan) may add entries of its own too — unadopted findings surfaced
the same way at ship.

### Stopping and resuming

Each stage drops a marker under `.devloop/state/<slug>/` as its gate clears. If a run is cut short
(context limit, Ctrl-C, crash), **run the same command again** — it skips the completed stages and
picks up where it stopped.

⚠️ One exception: a plain resume of an in-flight import must **omit** `--from`. Passing `--from`
again always forces a full re-import through the front door.

Whenever drive halts, it emits a single stop report naming what stopped, why, the next command to run,
and the durable record on disk. A silent stop is the one thing it never does.

### Shipping

drive stops one deliberate step short of the side effect and hands off. Run `/clear` (or start a new
session) for fresh context, then:

```
/devloop:ship <feature>
```

ship gates on the verify PASS verdict, flips the ROADMAP row to `shipped`, pushes the feature's
branch, and opens a PR. It never merges, never force-pushes, and refuses to push the default branch —
the PR is the checkpoint. It needs an `origin` remote and `gh` on PATH.

You can drive a feature all the way through verify in a local-only repo with no remote; only ship
needs one.

## What devloop puts in your repo

```
.devloop/
  ROADMAP.md        committed — one row per feature: slug | status | goal | risk | depends | Boundary
  CONSTITUTION.md   committed — your project's thin principles
  CONFIG.md         committed — model tiering and behavior toggles, scaffolded inert
  state/            gitignored — resume markers and machine state
  archive/          gitignored — ephemeral docs swept here after a successful push
  worktrees/<slug>/ gitignored — the feature's own checkout, where the files below are written
specs/<slug>/
  SPEC.md           committed — the durable contract
  IMPORT.md         committed — import provenance, when the feature came from an external spec
  PLAN.md, INTENT.md, RESEARCH.md, VERIFY.md, REVIEW.md, ASSUMPTIONS.md   ephemeral (see below)
docs/learn/         committed — regenerable reference docs, on brownfield repos
```

**Review and commit:** `.devloop/ROADMAP.md`, `.devloop/CONSTITUTION.md`, `.devloop/CONFIG.md`, and
`specs/<slug>/SPEC.md` are the durable record — devloop commits them itself, scoped, as it goes. `docs/learn/*.md` are
regenerable reference docs the pipeline writes and commits for the planner and implementer to read.

**Ignore:** everything under `.devloop/state/`, `.devloop/archive/`, and `.devloop/worktrees/`. init
writes all three `.gitignore` lines; if a state file ever ends up tracked, doctor flags it (see
Troubleshooting).

**Where they land:** `specs/<slug>/` and the `.devloop/` durables are committed on the feature branch,
which by default is checked out in the feature's own worktree rather than in your tree — see Worktree
isolation below.

**Ephemeral by default:** the other `specs/<slug>/` docs stay untracked and ship moves them to
`.devloop/archive/<slug>/<timestamp>/` after the push succeeds. `SPEC.md` and `IMPORT.md` are never
swept, and a git-tracked file is never moved. To keep the process docs in branch history instead, see
the retention directive below.

## Standalone commands

Every stage runs on its own. `<feature>` is the feature name; devloop slugifies it the same way
everywhere.

| Command | Argument | What it does |
|---|---|---|
| `/devloop:drive` | `<feature> [--from <path>]` | Run the whole pipeline for one feature. |
| `/devloop:init` | `[auto]` | Bootstrap the repo (ROADMAP, CONSTITUTION, CONFIG, gitignore fence). |
| `/devloop:learn` | `[auto]` | Read the codebase and (re)generate `docs/learn/*.md`; may propose evidence-cited principles for the constitution. Greenfield repos report a clean no-op. |
| `/devloop:adopt` | — | Detect a prior framework's specs — GitHub Spec Kit's `.specify/` (including its `--timestamp` layout) or a GSD-Core `.planning/ROADMAP.md` roster — and scaffold a `planned` roadmap row + import snapshot per feature/phase. Originals are never touched. Attended runs also offer to seed `.devloop/CONSTITUTION.md` from the source's declared principles. |
| `/devloop:decompose` | `<feature>` | Split one feature spec into per-slice delivery stories, each scoped to a single engineer and repo, scaffolding a `planned` row + snapshot each. |
| `/devloop:doctor` | `[<feature>] [--fix]` | Diagnose pipeline health; `--fix` applies the work-safe repairs. |
| `/devloop:ship` | `<feature>` | Push the branch and open the PR. |
| `/devloop:discuss` | `<feature> [auto] [--from <path>]` | Clarify intent; records questions, answers, assumptions. |
| `/devloop:research` | `<feature>` | Answer the open research questions. |
| `/devloop:spec` | `<feature>` | Write the SPEC. |
| `/devloop:plan` | `<feature> [replan]` | Turn the SPEC into a task plan. |
| `/devloop:implement` | `<feature>` | Work the plan into code, test-first. |
| `/devloop:verify` | `<feature> [stage=plan\|impl]` | Grade the feature against its SPEC (`impl` default). |
| `/devloop:review` | `<feature> [target=plan\|impl\|spec] [auto]` | Advisory quality findings (`impl` default); `target=spec` runs a pre-plan completeness audit and accepts a bare `auto` token for autonomous runs. Never gates. |

`adopt` and `decompose` are **scaffolders**: they stop after minting the `planned` rows and snapshots
and never invoke drive. You drive each scaffolded slug yourself afterwards. Both need
`.devloop/ROADMAP.md` to exist — run `/devloop:init` first. Both are attended by default. Headless
(no `AskUserQuestion`), `decompose` and `adopt`'s Spec Kit arm proceed only for a single,
collision-free feature and otherwise stop and tell you to re-run interactively; `adopt`'s GSD arm
instead proceeds with its checkbox-derived pending-phase set even when there's more than one,
stopping only on a slug collision, both-marker ambiguity, or a source-identity flag (an edited-source
re-run naming an already-imported phase).

`ship` is the one command Claude will never select on its own — you always type it.

## Configuration

Project principles live in `.devloop/CONSTITUTION.md`. Model tiering and pipeline-behavior
toggles, both opt-in, live in `.devloop/CONFIG.md`. Neither is a settings *file format* devloop
invents — both are plain tracked markdown you edit directly.

### Model tiering

Opt-in per repo. Before dispatching one of the seven agent-borne stages (research, plan, implement,
verify, doctor, review, learn), the skill runs `scripts/config-get.mjs <agent-name>` against
`.devloop/CONFIG.md`'s `## Models` table; a non-`inherit` value becomes that dispatch's model
parameter. Inline stages (discuss, spec, ship, drive itself) are never reached by a per-invocation
model param and always run at the session model, and the `CLAUDE_CODE_SUBAGENT_MODEL` env var, when
set, outranks this config regardless of what the table says.

To activate: edit a value in `.devloop/CONFIG.md` away from `inherit` and **commit the edit** — like
`ROADMAP.md` and `CONSTITUTION.md` it's a tracked durable, not machine state, and an uncommitted edit
never travels with the repo. `init` scaffolds the
file all-`inherit`; a repo inited before this feature won't have it — create it yourself from the
scaffold shape in
[`../skills/init/references/CONFIG.md`](../skills/init/references/CONFIG.md), which also carries the
tier recommendation.

Tiering pairs well with Claude Code's experimental [advisor
tool](https://code.claude.com/docs/en/advisor): subagents inherit the session's configured advisor,
so tiering an agent down (say, implementer to a cheaper model) while setting `advisorModel` to a
stronger one gets escalation-at-decision-points inside exactly the agents you made cheap. That's a
Claude Code setting, not a devloop one — devloop has no way to set it per agent, and it currently
requires the Anthropic API (not available via Bedrock/Vertex/Foundry).

### Behavior toggles

The same file's `## Behavior` table holds six pipeline toggles, all scaffolded at their defaults and
all deliberately one-directional: a setting can make the pipeline *more* conservative, never extend
its autonomy past an existing gate.

- `worktree: off` — work the feature in your own checkout instead of a per-feature worktree; see
  Worktree isolation below for exactly what `off` does and doesn't undo.
- `heal: off` — skip the self-heal loop entirely; a verify FAIL stops and surfaces to you
  immediately instead of attempting up to 3 autonomous repairs.
- `heal-replan: off` — keep self-heal, but when the loop escalates (exhaustion, or an immediate
  blocking discovery mid-heal) stop instead of taking the one automatic plan-radius re-plan.
- `spikes: off` — research never runs worktree feasibility spikes; questions that would need one
  come back as named risks instead.
- `claude-md-line-budget` / `claude-md-import-budget` — retune doctor's advisory `claudeMdBloat`
  thresholds (defaults 200 lines / 5 eager imports) for repos whose CLAUDE.md is legitimately
  larger. Advisory only — never blocks.

Same activation rule as tiering: edit the value, commit the edit. Anything malformed or absent
just means the default — the file can never break the pipeline.

### Worktree isolation

On by default. drive works the feature in its own git worktree at `.devloop/worktrees/<slug>/` — a
second checkout of the same repo, on the feature branch. Your checkout is left alone: it never
switches branches, and your uncommitted work is never touched or committed by the pipeline. The
feature branch — and the PR ship opens from it — is the deliverable.

Three setup commits can still land on whatever branch you have checked out: init's scaffold commit, a
brownfield `chore(learn)` commit, and — only on a repo inited before this feature — one commit adding
`.devloop/worktrees/` to `.gitignore` (skipped with a warning if you have your own uncommitted
`.gitignore` edits). Nothing else the pipeline writes reaches your tree.

**A fresh worktree has no dev state.** It carries your tracked files but nothing gitignored —
`node_modules`, virtualenvs, `.env`. The implementer runs the project's install step at the feature
root when the test command needs it, and reports having done so. For a stack where that's impractical
(very large installs, machine-pinned setup), `worktree: off` is the escape.

**`worktree: off` stops creation only.** A worktree already registered for a slug still wins, so a
feature already in flight keeps running there. To actually bring one back in-tree, remove it:

```
git worktree remove --force .devloop/worktrees/<slug>
```

**If the worktree is gone, nothing committed is lost** — commits live on the feature branch in the
repo's shared object store. Re-run `/devloop:drive <feature>`: drive attaches a fresh worktree to the
surviving branch and re-enters at the first stage whose artifact is missing, so committed tasks are
not redone. Uncommitted stage docs (PLAN.md, VERIFY.md, …) go with the directory and that stage
re-runs.

⚠️ Delete the directory with `rm -rf` and git still has it registered: drive stops with "branch
`<slug>` is already checked out in another worktree". Run `git worktree prune`, then re-drive. Use the
`git worktree remove` command above and this never happens.

**After ship.** A successful push and archive removes the worktree and deliberately keeps the branch —
the PR owns it from there. ship keeps the worktree instead, with a warning naming the paths, when it
still holds untracked files under `specs/<slug>/` or any modified tracked file.

### Principles

The constitution holds your project's thin, non-negotiable principles — the things every stage
respects while specifying and planning. init writes a starting set (autonomous mode writes just the
TDD principle, *"All behavior lands via a failing test first"*). **Edit it freely.** On a brownfield
repo, `/devloop:learn` can propose additional principles the codebase already enforces, each with
cited evidence. Attended `/devloop:adopt` runs can also seed principles re-authored from a prior
framework's constitution-like doc — confirmed one at a time before anything is appended.

Keep them enforceable as discipline, not file-by-file rules — those belong in a linter or hook.

### Retention directive

By default the process docs (INTENT/RESEARCH/PLAN/VERIFY/REVIEW/ASSUMPTIONS) stay untracked and ship
archives them post-push. To keep them committed in branch history instead, add this exact principle
line to `.devloop/CONSTITUTION.md`:

```
Process docs: keep
```

⚠️ Plain or `N.`-numbered, nothing else on the line. Both drive and ship detect it with one
deterministic case-insensitive check — **prose variants are not honored**: a bulleted, bolded, or
reworded version reads as absent and the archive default applies.

With the directive present, drive commits all of `specs/<slug>/*.md` (rather than `SPEC.md` alone) and
ship leaves those docs in place. The resume markers under `.devloop/state/` are archived either way —
they are machine-local hints, and leaving them behind would make a later re-drive of the same feature
silently skip the revision.

### The gitignore fence

init ensures `.gitignore` carries these three lines:

```
.devloop/state/
.devloop/archive/
.devloop/worktrees/
```

Machine state must never enter git history. If you add these yourself, init leaves them alone.

### Reserved slugs

`active`, `heal-active`, `stage-active`, and `kill` are reserved for machine state. A feature that
slugifies to any of them gets `-feature` appended — a feature named "active" becomes `active-feature`.

## Troubleshooting

### Run doctor first

```
/devloop:doctor <feature>          # diagnose
/devloop:doctor <feature> --fix    # diagnose and repair
```

Omit the feature name and doctor reads the in-flight one from `.devloop/state/active`. Three verdicts:

- **CLEAN** — nothing to report.
- **ISSUES** — resolvable: safe fixes applied, or warnings that don't block. Stale `docs/learn/` docs
  always land here (remedy: `/devloop:learn`), never as a block. A destroyed `test(scope)→feat(scope)`
  pair on a repo-unique TDD task lands here too (remedy: restore the pair from reflog or re-commit the
  test), also never a block — verify's TDD hard-fail is the eventual backstop if you don't.
- **BLOCK** — the pipeline must not resume. drive runs doctor before every resume and stops on a
  BLOCK.

`--fix` only ever applies work-safe repairs: deleting a marker whose artifact is gone, clearing a
stale pointer. It never touches your working tree.

### "dirty tree" BLOCK

Uncommitted changes in the tree the pipeline is about to work in. doctor **preserves** it — never
stashes, discards, or commits for you. Commit or stash the named changes, then re-run. This is a
block rather than a warning because an unattended run would otherwise mix those changes into its own
commits.

In worktree mode the graded tree is the feature's worktree, so your own uncommitted work never blocks
a run. Your checkout is graded only with `worktree: off` and no worktree registered for the feature.

A tracked file under `.devloop/state/` blocks an automated drive too (an attended doctor run reports
it as a warning; it was force-added past the gitignore fence); the remedy is `git rm --cached` on it.

### Import divergence stop

When a feature came from an external spec, drive checks the coverage table in `specs/<slug>/IMPORT.md`
before planning. If any source criterion is recorded as `narrowed` or `out-of-repo` — covered
partially, or not by this repo at all — the divergence must reach a human first.

Interactively you get a prompt: accept the recorded divergence, or stop and revise the spec. Headless,
drive stops and names the command to accept it:

```
node /path/to/devloop/scripts/atomic-write.mjs --hash specs/<slug>/IMPORT.md .devloop/state/<slug>.import-ack
```

In worktree mode `IMPORT.md` lives under `.devloop/worktrees/<slug>/` — the stop report prints the
command with the path already resolved, so copy it from there rather than retyping it.

⚠️ Then re-run `/devloop:drive <feature>` — **without** `--from`, which would re-import the source
and invalidate the acknowledgment you just wrote. The acknowledgment is keyed to the file's exact
content, so any re-import or re-spec that changes it makes the gate stop again.

### Bug assessment stop

A bug report gets a read-only assessment before anything runs. Two outcomes stop the pipeline with no
branch and no commits: a verdict of `invalid`, or `low` confidence in the root cause. There's no
override — re-run `/devloop:discuss` with more information (a reproduction, a stack trace, the
observed vs expected behavior) and the assessment is rewritten.

### "already shipped"

ship stops cleanly when this feature was already shipped and reports the existing PR URL. To ship a
genuine new revision cycle, assert it explicitly:

```
node /path/to/devloop/scripts/state-clear.mjs .devloop/state/<slug>/ship.done
/devloop:ship <feature>
```

To *start* a revision on a shipped feature, just run `/devloop:drive <feature>` again — it reports
that it's starting a revision cycle over the existing SPEC, and the spec stage revises rather than
replaces the contract.

### Other stops

- **T-id continuity BLOCK at the plan seam** — re-planning renumbered, rebound, or dropped task ids
  relative to the last lint-passed baseline. drive attempts one automatic repair by invoking the plan
  skill with the violation details as discovery. If repair re-plans fail or you want an intentional
  from-scratch re-plan (discarding the prior id assignment), run:
  ```
  node /path/to/devloop/scripts/state-clear.mjs .devloop/state/<slug>.plan.snap
  ```
  then re-run drive. ⚠️ **Cross-cycle behavior:** keep-mode projects (tracked PLAN.md surviving
  ship) preserve task ids and the retired ledger across revision cycles; archive-mode projects
  restart numbering at `T1` per cycle.
- **verify FAIL after a resume** — the feature was previously green, so a failure means state changed
  underneath. drive stops rather than auto-healing. Inspect, or delete
  `.devloop/state/<slug>/implement.done` to let the heal loop re-run.
- **A stage cycling without progress** — the re-plan loop, the heal loop, and the re-gate re-entries
  are each bounded and stop rather than spinning. When the stop came from a spent re-plan budget, the
  report names the single-use budget file under `.devloop/state/` to remove if you want to grant
  another attempt.
- **`inconsistent resume state`** — a marker is present but its artifact is gone. `/devloop:doctor
  <feature> --fix` normally repairs this; the stop report names the marker to delete otherwise.
- **Kill switch armed** — symptom: *every* tool call is denied, reads included, no matter which stage
  or feature you're running; the deny reason names the kill switch but not the marker path. See
  [`../README.md`](../README.md#kill-switch) for how to arm and clear it.
- **Stale `stage-active` marker** — symptom: a stage's writes (verify/review readonly, implement's
  `specs/` freeze, ship's git-safety rules) are denied even though no stage is currently running. A
  crashed verify/review/implement/ship run can leave `.devloop/state/stage-active` live past its
  process; the guard's own deny message deliberately doesn't print the remedy (printing it would teach
  the bypass to whichever agent was just denied). Remedy:
  `node /path/to/devloop/scripts/state-clear.mjs .devloop/state/stage-active` (or just delete the
  file). `drive` clears this marker automatically at the start of every run, so this only bites a
  *standalone* stage invocation after a crash — and the marker self-expires anyway: once its mtime is
  over an hour old the guard treats it as crash residue and disarms. The marker is never refreshed
  mid-stage, so an `implement` run legitimately longer than an hour also loses the guard.
