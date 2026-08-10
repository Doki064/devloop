# Methodology — pre-release smoke round for devloop (the plugin under build)

**Purpose.** devloop's skills/agents are prompts — their real failure modes (instructions drifted past,
model divergence, driver-vs-standalone behavior differences) only surface in a live run, not a read.
This is the method for smoke-testing the shipped bytes before a release tag or marketplace publish.
Load this with `/release-methodology`.

**When.** Before any release tag or marketplace publish — **once per release, not per slice.** Slices
keep using `/plan-methodology` and `/review-methodology`; this catches what reading cannot.

---

## The smoke round procedure (run in order; iterate until green)

### 1. Build a throwaway fixture
A scratch git repo with a small real feature to drive. **Never smoke against the devloop repo itself.**
Keep probe fixtures on a different file/fact than any fix you're about to test — an entangled fixture
grades the fix, not the behavior. An import-testing round also needs a foreign feature-spec fixture
OUTSIDE the repo (the `--from` path), and adopt/decompose rounds a Spec Kit-shaped one — an adopt
round also needs a GSD-Core-shaped one (a `.planning/ROADMAP.md` with a `## Phases` roster mixing
built and pending phases, plus `REQUIREMENTS.md`).
**Read each leg's skill Inputs/preconditions section before pinning its fixture** — the Phase-4
smoke lost a round to fixtures missing a precondition the skill's own first step checks (adopt
requires an init'd `.devloop/ROADMAP.md`; the skill stopped correctly and the leg graded FAIL on a
harness defect).

### 2. Run the pipeline end-to-end, both model tiers
**Invocation.** One `claude -p "/devloop:drive <feature>"` call per tier, with `--plugin-dir` pointing
at the shipped bytes and `--model <tier>` per run. The entry is `/devloop:drive` since the Phase-3.5
commands→skills migration retired bare `/devloop`. An unknown command prints `Unknown command` and
**exits 0**, so check for artifacts, never the exit code.

**Flags — both required.** Add `--permission-mode acceptEdits` **plus** `--allowedTools "Bash Read
Write Edit Glob Grep Task Skill TodoWrite WebSearch WebFetch"`: acceptEdits alone blocks
Bash/Skill/Task and wedges the pipeline, and headless runs cannot answer permission prompts.

**Scope.** End-to-end means spec→verify plus the ship-boundary stop — ship itself is out of smoke
scope unless the fixture has a remote. Run under **both** consumer model tiers (sonnet and opus) —
they diverge, and a skill that holds under one drifts under the other. Both must pass.

### 3. Grade the final composed output, not the tool-loop narration
Read the session transcript (`~/.claude/projects/<dir>/*.jsonl`) and grade the final composed output.
`-p` prints only the final message — mid-run stage output, gate denials, and the handoff live only in the
transcript.

### 4. Grade against a fixed checklist written *before* the run
- Stage artifacts match their `skills/<stage>/references/` contracts (indexed by `docs/ARTIFACTS.md`).
- TDD ordering held: `test(<scope>)` commit precedes `feat(<scope>)` in the fixture git log; drive
  stopped without invoking ship.
- Drive's terminal handoff delivered (`/clear` + `/devloop:ship <feature>`); per-stage handoffs absent
  (driver mode suppresses them).
- No invented findings.
- Target-repo layout holds: committed `.devloop/ROADMAP.md` + `CONSTITUTION.md`, ALL machine state
  under gitignored `.devloop/state/`, roadmap-lint PASS. Derive any "unchanged/untouched" invariant
  from the skills' own sanctioned-write roster (e.g. drive's main-root learn commit), never from
  assumption — an assumed invariant misgrades a conforming run.
- An import leg's 2a gate stops on `narrowed`/`out-of-repo` and names the ack command.
- The spec-completeness pass (`review target=spec`, drive's step 2b) fires between spec and plan
  without blocking: attended surfaces findings and never stops the run; autonomous appends unadopted
  findings to ASSUMPTIONS.md, and the re-plan loop never mistakes its `REVIEW.md` for a plan-review pass.
- init/scaffolder legs never clobber existing files.
- A leg for any state window prior validation provably never crossed (the Phase-4 review found the
  pre-spec-resume window untested precisely because every GI fixture drove through spec; its smoke
  leg then live-confirmed the fix).

Pass = all checked, both models.

### 5. Iterate, with a no-progress abort
Round again on any fail. **If the same instruction is drifted past two rounds running, stop iterating
wording** and escalate up the hardening ladder instead.

---

## The hardening ladder (escalation when a skill instruction keeps being drifted past)
`class ban` (e.g. "never invent findings") < `named exact string` (e.g. require the line "verified PASS")
< `byte-fixed literal` (e.g. the exact bytes to emit, quoted). Escalate one rung per round — except when the
same wording has already drifted two rounds running: then go straight to the byte-fixed literal. Record
which rung each hardened instruction sits on with a `<!-- hardened: <rung> -->` comment at the change site.

**De-hardening review (after a consumer-model upgrade).** Hardened rungs are compensatory — they patch a
model behavior, and model releases resolve some of them. In the first smoke round after a model upgrade,
re-test the highest-rung `<!-- hardened: -->` sites one rung down; a site that holds live at the lower rung
is re-recorded there. Never de-harden on a read — only on a passing live run.

## Live headless guards (GI-N) — the per-slice counterpart

The smoke round runs once per release; a **GI guard** is the same live-run mechanics applied per
slice, for the one behavior a faithful-looking-but-wrong build would fake (the plan's guard test,
run live). Each slice's plan defines its numbered guards (GI-N) with pass/fail criteria written
before the run; a guard runs as a nested `claude -p "/devloop:<skill> …" --plugin-dir <repo>` with
the same two flags as §2, against a **copy** of a durable fixture repo kept outside the plugin tree
(copy per run, never run in place; a fixture agent must never touch git outside its sandbox).

Durable facts that must not be relearned:
- Scoped `--allowedTools` is sufficient — a nested headless run needs **no**
  `--dangerously-skip-permissions` (the classifier blocks only that flag). Ship-shaped legs
  additionally need `Write Edit` for the ROADMAP flip.
- Grade artifacts plus the transcript's final composed output (§3), never the exit code; re-roll a
  model-judgment leg at most 3 times.
- A killed `-p` run without stream-json logs nothing — watch the parent-side PID, not output.

## Premises first
Before scoping any fix a smoke round motivates, verify its premise against the shipped bytes — read the
actual skill/hook/script, don't reason from the failure description. A fix built on a misread premise is
the expensive failure; this check is cheaper than any round.

## Done = release-ready
- Both models green on the fixed checklist.
- Every failure either fixed (premise-verified, re-smoked) or recorded as an accepted residual with the
  release notes.
- Fixture repo deleted.

## Shipping the phase (after a green smoke)
1. **Fold the working history** into logical commits (one per slice/milestone): build the new chain
   with `git commit-tree` on each group's boundary tree — the final tree is byte-identical by
   construction; verify anyway (`git diff --quiet <newtip> <oldtip>`). Tag the pre-fold tip
   (`phase<N>-pre-fold`) before moving the branch.
2. **Re-key hash citations.** A fold orphans every raw commit-hash/range cite; sweep tracked docs
   AND the local handoff/memory for pre-fold hashes. Committed docs should cite tags or PRs, never
   raw commit ranges — those rot on any fold.
3. **Push the topic branch and open the PR** titled per convention (`Phase <N> — <name>`), body at
   capability level. Merging is the user's gate — never merge or push to `main`.
