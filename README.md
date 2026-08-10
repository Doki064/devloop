# devloop

A Claude Code plugin that automates a **spec-driven, test-driven** software lifecycle — from a feature idea to a shipped PR — designed to run **autonomously** on your projects, at high quality.

## Pipeline
Per feature: `discuss → research → spec → plan → implement → verify → ship`, with a cross-cutting `doctor` and an advisory `review` lane.

The `discuss`/`research` front-end is **uncertainty-gated** — skipped when intent is already clear. The `spec → ship` core always runs. A driver sequences the whole pipeline autonomously, and each stage is also runnable on its own.

Key ideas:
- **The SPEC is a falsifiable contract** — every criterion maps to a test.
- **A defense-in-depth TDD gate** — test-before-feat, enforced in the implement procedure, the verifier, and a commit hook.
- **A bounded working set** — quality doesn't degrade as the project grows.
- **Scoped re-entry** — blast-radius re-gating plus traceability, so a requirements change re-runs only what it affects.

Spec-Kit-grade rigor without Spec-Kit's rigidity.

## Documentation
- **[docs/USAGE.md](docs/USAGE.md)** — how to run it.
- **[docs/EXAMPLES.md](docs/EXAMPLES.md)** — worked walkthroughs.
- **[CHANGELOG.md](CHANGELOG.md)** — what's in it.
- **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — design and rationale.

## Requirements
- **`git`, `node`, and the [`gh` CLI](https://cli.github.com/)** — ship uses `gh` to open the PR.
- **No POSIX shell needed on Windows.** devloop's skills issue only `git`/`gh`/`node` commands, which
  run the same under Bash and [Claude Code's PowerShell tool](https://code.claude.com/docs/en/setup#set-up-on-windows).
  Verified under PowerShell 7+ (pwsh); the PowerShell 5.1 fallback Claude Code uses when 7+ isn't
  installed is untested by devloop.

The commit hooks and gate scripts (`hooks/`, `scripts/`) are cross-platform Node — no shell or `jq`
dependency — and fire on both the `Bash` and `PowerShell` tools. Skills arm stage/heal markers through
those same Node scripts, so the stage and heal guards are fully live under either shell.

## Try it locally
```
claude --plugin-dir .
```
Drive a feature with `/devloop:drive <feature>`; run any stage on its own with `/devloop:<stage> <feature>`.

## Worktree isolation
On by default. `drive` works each feature in its own git worktree at `.devloop/worktrees/<slug>/`, so
your checkout never switches branches and your uncommitted work is never touched — the feature branch,
and the PR `ship` opens from it, is the deliverable. A fresh worktree carries your tracked files but no
gitignored dev state (`node_modules`, virtualenvs, `.env`); the implementer runs the project's install
step there when the test command needs it. Set the `worktree` row to `off` in `.devloop/CONFIG.md`'s
`## Behavior` table to keep working in-tree — that stops *creation* only, so a worktree already registered for a feature still wins. See
[`docs/USAGE.md`](docs/USAGE.md) for recovery and removal.

## Model tiering
Opt-in, per repo. `init` scaffolds `.devloop/CONFIG.md` with a `## Models` table, all seven tierable
agents set to `inherit`. To activate, edit a value away from `inherit` and **commit the edit** — like
`ROADMAP.md` and `CONSTITUTION.md` it's a tracked durable, and an uncommitted change never travels
with the repo. Repos inited before this feature won't have the file; create it
yourself from the scaffold in
[`skills/init/references/CONFIG.md`](skills/init/references/CONFIG.md). Only the seven agent-dispatched
stages (research, plan, implement, verify, doctor, review, learn) are tierable this way — inline stages
(discuss, spec, ship, drive itself) always run at the session model — and the `CLAUDE_CODE_SUBAGENT_MODEL`
env var, when set, outranks this config regardless of what the table says.

The same file's `## Behavior` table holds opt-in pipeline toggles — turn off worktree isolation or
the self-heal loop, drop its automatic re-plan, disable research spikes, retune doctor's
CLAUDE.md-size advisory. Every
toggle only makes the pipeline more conservative, never more autonomous; see
[`docs/USAGE.md`](docs/USAGE.md) for the full list.

## Kill switch
An emergency brake, per machine. Arm it from a terminal:
```
mkdir -p .devloop/state && touch .devloop/state/kill
```
On PowerShell — or any shell — devloop's own helper does the same thing and creates the directory for
you:
```
node /path/to/devloop/scripts/atomic-write.mjs --stamp .devloop/state/kill
```
While that file exists **every** tool call in this repo is denied, reads included — no exceptions. The
hook's own deny message never names the file, so this is deliberately the only place the clear
instruction lives: delete `.devloop/state/kill` to release the brake (cross-shell:
`node /path/to/devloop/scripts/state-clear.mjs .devloop/state/kill`).
`.devloop/state/` is gitignored, so the brake is local to your machine and never travels with the repo.
After clearing, a plain re-drive resumes from markers as usual.

## License
MIT
