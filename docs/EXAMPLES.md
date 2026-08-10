# devloop — worked examples

Six terminal-session walkthroughs: what you type, what you're asked, what lands on disk. They share
one running example — **notekeeper**, a small Node CLI — so read them in order as one project's
life, or jump to the one matching your situation.

- **The slug.** devloop slugifies a feature name (lowercase, hyphens) and names that feature's
  directory `specs/<slug>/`. Short feature name, short slug.
- **Where things live.** Committed: `specs/<slug>/`, `.devloop/ROADMAP.md`,
  `.devloop/CONSTITUTION.md`, `.devloop/CONFIG.md`. Machine state: gitignored `.devloop/state/`,
  never in git. Full
  roster: `docs/ARTIFACTS.md`.
- **Which tree.** By default drive works the feature in its own worktree at
  `.devloop/worktrees/<slug>/`, so the paths shown below are written there, on the feature branch —
  your own checkout stays on its branch and keeps its uncommitted work (`docs/USAGE.md` → Worktree
  isolation).

---

## 1. Drive a feature on a fresh repo

**Goal:** notekeeper is an empty directory. Add a `--version` command, spec-first and test-first.

**You type:**

```
/devloop:drive add a version command
```

**You'll be asked:** scoping questions (goal, success criteria, edge cases), answered into
`specs/add-a-version-command/INTENT.md` — none at all if your intent is already clear. Between spec
and plan, the spec-completeness review (`review target=spec`) may also surface an implied gap the
SPEC doesn't state — adopt it as a new criterion, or skip and move on.

**What lands:**

```
specs/add-a-version-command/
  INTENT.md          # your triage answers
  SPEC.md            # acceptance criteria (EARS)
  PLAN.md            # tasks with scope= and covers=
  REVIEW.md          # advisory plan review
  VERIFY.md          # graded verdict
.devloop/ROADMAP.md       # + row: | add-a-version-command | active | ... |
.devloop/CONSTITUTION.md
.devloop/CONFIG.md        # model tiering + behavior toggles, scaffolded inert
.gitignore                # + .devloop/state/ , .devloop/archive/ , .devloop/worktrees/

commits: chore(init): scaffold devloop durables
         chore(add-a-version-command): mint/update ROADMAP row
         test(version): assert --version prints package.json version
         feat(version): print version and exit 0     (RED before GREEN, enforced)
         docs(add-a-version-command): pipeline artifacts
```

The repo had no commits, so drive ran `init` first and classified it **greenfield** (an existing
durable is reported **kept**, never clobbered), then worked an `add-a-version-command` branch in its
own worktree — your checkout never moved. The
artifacts trace end to end — an EARS criterion, the ROADMAP row, the task covering it:

```markdown
- **AC-1** [truth]: WHEN the CLI is invoked with `--version` THE SYSTEM SHALL print the version
  from package.json and exit 0.

| slug                  | status | goal                  | risk | depends | Boundary              |
|-----------------------|--------|-----------------------|------|---------|-----------------------|
| add-a-version-command | active | print the CLI version | low  | []      | version output only   |

- **T1** [tdd] scope=`version` deps=[] covers=[AC-1]: …
```

**You'll see** the run stop at the ship boundary — drive never pushes. Run `/clear` for fresh
context, then:

```
/devloop:ship add a version command
```

ship gates on the `PASS` verdict, refuses to run on your default branch, flips the ROADMAP row to
`shipped`, pushes the branch, and opens a PR — never a merge, the PR is the checkpoint.

**What the PR carries:** the verdict, any `MANUAL` criteria as a checklist, assumptions taken
without you, and a link to `SPEC.md`. Working docs then move to
`.devloop/archive/<slug>/<timestamp>/` and `SPEC.md` stays put (`docs/USAGE.md` → Configuration).

**If a run is interrupted** (context limit, Ctrl-C, crash), re-run the same command — finished
stages are skipped and drive health-checks before resuming.

**Next:** walkthrough 2, if you want devloop to learn an existing codebase first.

---

## 2. Onboard an existing codebase

**Goal:** notekeeper already exists — `src/`, `tests/`, a year of commits — and you want devloop to
work with its conventions rather than against them.

**You type:**

```
/devloop:init
/devloop:learn
```

`init` classifies the repo **brownfield**, creates only what's missing (each durable reported
**created** or **kept**), and never touches your `CLAUDE.md` or docs.

**You'll be asked:** which evidence-backed principles to merge into `.devloop/CONSTITUTION.md`
(e.g. "conventional commits: commitlint config + 40-commit history"). Headless, only evidence-cited
ones are written; the rest come back as suggestions.

**What lands:**

```
docs/learn/OVERVIEW.md      # module map, entry points, data flow
docs/learn/CONVENTIONS.md   # naming, commit, error-handling rules as observed
docs/learn/TESTING.md       # test layout and the runnable test command
.devloop/ROADMAP.md         # created or kept
.devloop/CONSTITUTION.md    # created or kept; + confirmed principles
.devloop/CONFIG.md          # created or kept; scaffolded inert
.gitignore                  # + .devloop/state/ , .devloop/archive/ , .devloop/worktrees/

commits: chore(init): scaffold devloop durables
         chore(learn): first pass reference docs
```

Every claim cites `file:line`. Line 1 carries a stamp —
`<!-- devloop-learn: sha=<40-hex> scope=src/ tests/ -->` — marking the file devloop's own, so a
refresh rewrites it wholesale; an unstamped file under `docs/learn/` is yours, never touched.

**Next:** `/devloop:drive <feature>` as in walkthrough 1 — planner and implementer read these docs
instead of re-sweeping your source, and drive refreshes them when they go stale. A `/devloop:learn`
with nothing changed reports "up to date" and writes nothing.

---

## 3. Import a feature spec written elsewhere

**Goal:** a spec for password reset was authored outside devloop (product doc, another tool, another
session) and sits at `./specs-inbox/password-reset.md`. Bring it through the front door.

**You type:**

```
/devloop:drive password reset --from ./specs-inbox/password-reset.md
```

**You'll be asked** about every gap marker in the source (`[Needs clarification]`, `To be
validated`, a tracker `Not Started`) — each becomes a triage question rather than a silent guess.
Between spec and plan, the spec-completeness review surfaces the same way as in walkthrough 1 —
adopt any gap it finds, or skip.

**What lands:**

```
specs/password-reset/
  IMPORT.md          # ## Source: path + verbatim snapshot; ## AC mapping
  INTENT.md          # answers to the gap-marker questions
  SPEC.md            # re-authored EARS criteria, never a verbatim copy

commits: chore(password-reset): import snapshot
         docs(password-reset): AC mapping
```

`IMPORT.md` is durable provenance — never archived. Its mapping records one row per source AC:

```markdown
## AC mapping
- **AC-1 ← AC-1:** covered
- **AC-2 ← AC-2:** narrowed
- **(none) ← AC-4:** out-of-repo
```

**You'll see a stop** if any row isn't `covered` — drive halts before planning and asks whether to
accept the divergence or revise. Headless, you get the report instead:

```
What stopped: import safety gate, before plan
Why:          specs/password-reset/IMPORT.md records a source AC that is not fully covered
              - **AC-2 ← AC-2:** narrowed
Next command: accept the recorded divergence and re-run —
              node /path/to/devloop/scripts/atomic-write.mjs --hash <feature-root>/specs/password-reset/IMPORT.md .devloop/state/password-reset.import-ack
              /devloop:drive password reset
Durable record: specs/password-reset/IMPORT.md, .devloop/state/password-reset/*.done
```

That acknowledgment holds only while `IMPORT.md` is unchanged, so the gate re-fires whenever the
mapping moves (`docs/USAGE.md` → Troubleshooting).

**When the source is revised,** re-run the exact same command with `--from`: devloop re-reads it
cold and **replaces** `## Source` and `## AC mapping` in place, amending existing `AC-N`s under
their stable IDs and withdrawing a dropped criterion to `## Out of scope`.

⚠️ To *resume* an interrupted import, omit `--from` — passing it always forces a full re-import.

**Next:** the run continues into plan and implement exactly as in walkthrough 1.

---

## 4. Adopt specs from a prior framework

**Goal:** notekeeper was previously run with GitHub Spec Kit. The repo carries a `.specify/` marker
and `specs/001-user-login/spec.md`. Carry those specs into devloop without disturbing them.

**You type:**

```
/devloop:adopt
```

No arguments — it detects the marker and enumerates the features itself. `.devloop/ROADMAP.md` must
already exist; run `/devloop:init` first if it doesn't.

**You'll be asked** to confirm the full `<dir> → <slug>` mapping and pick which features to import.
The devloop slug is **disjoint** — the numeric prefix is stripped, so `001-user-login` becomes
`user-login`, which never co-locates with Spec Kit's `specs/001-user-login/`. Collisions are flagged
and resolved with you, never by falling back to the prefixed name.

**What lands:**

```
specs/user-login/
  IMPORT.md          # ## Source: the whole source spec, snapshotted
.devloop/ROADMAP.md  # + row: | user-login | planned | ... |

commits: chore(adopt): mint planned ROADMAP rows
         chore(user-login): import snapshot
```

**You'll see** each confirmed feature minted as a `planned` row:

```markdown
| user-login | planned | email + password sign-in | med | [] | sign-in only; no SSO |
```

**The prior framework's originals are never modified or deleted,** and adopt **stops at scaffold** —
no plan, no implement, no drive (the same holds for a GSD-Core `.planning/ROADMAP.md` roster, adopt's
other supported source). Headless, a multi-feature Spec Kit import or any flagged collision (either
framework) stops and asks for an attended run; a GSD import instead proceeds with its
checkbox-derived pending-phase set even when there's more than one, stopping only on a collision,
both-marker ambiguity, or an already-imported-source flag.

**You'll be asked**, once scaffolding finishes, to confirm/edit/drop each principle devloop
re-authors from `.specify/memory/constitution.md` before anything is appended to
`.devloop/CONSTITUTION.md`.

**Next:** drive each seeded slug normally, one at a time (`/devloop:drive user-login`) — spec flips
the row `planned` → `active` and re-authors from the seeded source, exactly as in walkthrough 3.

---

## 5. Report a bug

**Goal:** `notekeeper --version` prints `v-undefined`. Get it fixed with the same evidence trail as
a feature.

**You type:**

```
/devloop:drive the version command prints v-undefined
```

No prefix or flag — the front door recognizes a bug from the text.

**You'll see** a read-only assessment first (no edits, no fix attempt), recorded in `INTENT.md`:

```markdown
## Assessment
- **verdict:** valid
- **severity:** med
- **confidence:** high
- **blast-radius:** zero — only src/cli.js reads the version string
- **route:** pipeline
```

At `valid` (or `likely-valid-needs-repro`) with `med`/`high` confidence the run continues through
the ordinary pipeline — same branch, same spec, same RED-then-GREEN commit pair as walkthrough 1. At
`invalid`, or `low` confidence, drive stops right there: zero fix commits, no feature branch, the
assessment recorded durably in `specs/<slug>/INTENT.md`.

**What lands** on the continuing path is walkthrough 1's tree, with a single `AC-1` stating the
*corrected* behavior — never the bug — plus a concrete repro:

```markdown
- **AC-1** [truth]: IF `package.json` has no `version` field THEN THE SYSTEM SHALL print the fallback
  version string and exit 0.
  e.g. `notekeeper --version` on a version-less package.json → `notekeeper 0.0.0-dev`, exit 0
```

Everything else the report mentioned goes under `## Out of scope` with a one-line reason.

**Next:** after a stop there's no override flag — re-run discuss with more information (a repro, a
stack trace, the version it last worked in) for a fresh assessment.

---

## 6. Split a feature that's too big

**Goal:** a "sharing" spec covers link sharing, an invite email flow, and a permissions UI. That's
three engineers' worth of work in one spec.

**You type:**

```
/devloop:decompose sharing
```

Hand over the source in the same message — a path, or the spec content pasted inline (no file on
disk needed). It also triggers on intent alone, e.g. "split this spec into delivery stories".

**You'll be asked** to confirm the proposal — slugs, collisions, proposed inter-slice `depends[]` —
and can adjust it or collapse it to one slice. Slices split along the **single-engineer /
single-repo** axis, and every source acceptance criterion must land in exactly one of them; an AC
that fits nowhere is reworked, never dropped.

**You'll see** every confirmed slice minted as a `planned` row in one pass:

```markdown
| share-links       | planned | public links with expiry     | med  | []              | link issuing only  |
| share-invites     | planned | email invite flow            | med  | [share-links]   | invite send/accept |
| share-permissions | planned | per-note permission editing  | high | [share-links]   | UI + API only      |
```

**What lands:**

```
specs/share-links/
  IMPORT.md          # ## Source: this slice's subset, not the whole spec
specs/share-invites/IMPORT.md
specs/share-permissions/IMPORT.md
.devloop/ROADMAP.md  # + one planned row per slice

commits: chore(sharing): mint planned ROADMAP rows
         chore(share-links): import snapshot
```

decompose **stops at scaffold** — no plan/implement/verify, never drive. Headless, a genuine
multi-way split stops and asks for an attended run; an unconfirmed split is never committed.

**Next:** drive the slices in dependency order, one per session (`/devloop:drive share-links`) —
each flips its row `planned` → `active`, re-authors its bounded source into acceptance criteria, and
runs the full loop from walkthrough 1.

---

## Where to go next

- Artifact formats and which stage owns each: `docs/ARTIFACTS.md`.
- Pipeline design, gates, and the disk layout: `docs/ARCHITECTURE.md`.
- Something looks inconsistent mid-feature: `/devloop:doctor <feature-name>`.
