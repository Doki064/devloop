# Using devloop

How to run the pipeline on your own repo. For what devloop *is* and why it's built this way, see
[`../README.md`](../README.md) and [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Getting started

devloop is not on a marketplace yet — load it from a local checkout:

```
claude --plugin-dir /path/to/devloop
```

You need `git`, `node`, and the [`gh` CLI](https://cli.github.com/) (ship uses `gh` to open the PR),
plus a POSIX shell on Windows (Git Bash or WSL).

Then, in the repo you want to work on:

```
/devloop:init
```

init classifies the repo greenfield vs brownfield, scaffolds `.devloop/ROADMAP.md` and
`.devloop/CONSTITUTION.md`, adds two `.gitignore` lines, and commits the scaffold. Existing files are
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

ship gates on the verify PASS verdict, flips the ROADMAP row to `shipped`, pushes the current branch,
and opens a PR. It never merges, never force-pushes, and refuses to push the default branch — the PR
is the checkpoint. It needs an `origin` remote and `gh` on PATH.

You can drive a feature all the way through verify in a local-only repo with no remote; only ship
needs one.

## What devloop puts in your repo

```
.devloop/
  ROADMAP.md        committed — one row per feature: slug | status | goal | risk | depends | Boundary
  CONSTITUTION.md   committed — your project's thin principles
  state/            gitignored — resume markers and machine state
  archive/          gitignored — ephemeral docs swept here after a successful push
specs/<slug>/
  SPEC.md           committed — the durable contract
  IMPORT.md         committed — import provenance, when the feature came from an external spec
  PLAN.md, INTENT.md, RESEARCH.md, VERIFY.md, REVIEW.md, ASSUMPTIONS.md   ephemeral (see below)
docs/learn/         committed — regenerable reference docs, on brownfield repos
```

**Review and commit:** `.devloop/ROADMAP.md`, `.devloop/CONSTITUTION.md`, and `specs/<slug>/SPEC.md`
are the durable record — devloop commits them itself, scoped, as it goes. `docs/learn/*.md` are
regenerable reference docs the pipeline writes and commits for the planner and implementer to read.

**Ignore:** everything under `.devloop/state/` and `.devloop/archive/`. init writes both `.gitignore`
lines; if a state file ever ends up tracked, doctor flags it (see Troubleshooting).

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
| `/devloop:init` | `[auto]` | Bootstrap the repo (ROADMAP, CONSTITUTION, gitignore fence). |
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

Everything configurable lives in `.devloop/CONSTITUTION.md`. There is no settings file.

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

init ensures `.gitignore` carries these two lines:

```
.devloop/state/
.devloop/archive/
```

Machine state must never enter git history. If you add these yourself, init leaves them alone.

### Reserved slugs

`active` and `heal-active` are reserved for machine state. A feature that slugifies to either gets
`-feature` appended — a feature named "active" becomes `active-feature`.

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

Uncommitted changes anywhere in the repo. doctor **preserves** the tree — it never stashes, discards,
or commits for you. Commit or stash your work, then re-run. This is a block rather than a warning
because an unattended pipeline run would otherwise mix your changes into its own commits.

A tracked file under `.devloop/state/` blocks an automated drive too (an attended doctor run reports
it as a warning; it was force-added past the gitignore fence); the remedy is `git rm --cached` on it.

### Import divergence stop

When a feature came from an external spec, drive checks the coverage table in `specs/<slug>/IMPORT.md`
before planning. If any source criterion is recorded as `narrowed` or `out-of-repo` — covered
partially, or not by this repo at all — the divergence must reach a human first.

Interactively you get a prompt: accept the recorded divergence, or stop and revise the spec. Headless,
drive stops and names the command to accept it:

```
mkdir -p .devloop/state && git hash-object specs/<slug>/IMPORT.md > .devloop/state/<slug>.import-ack
```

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
rm .devloop/state/<slug>/ship.done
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
  rm -f .devloop/state/<slug>.plan.snap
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
