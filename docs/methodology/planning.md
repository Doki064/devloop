# Methodology — how to plan, plan-review, and refine a devloop slice

**Purpose.** The working *method* for planning a devloop slice, reviewing your own plan, and refining
it until review-ready. Load this with `/plan-methodology <slice>`.

---

## The loop (run in order; iterate back to earlier steps as findings land)

### 1. Pick the next thing from the repo's own signals — not from memory
Read the phased build record (dev-local `.claude/PHASES.local.md`) and `grep -rn "DEFERRED(Phase <N>)"`.
The next component is whatever those name as pending. **Do not trust the session-start git snapshot or
memory** — both can be stale or contradictory. Confirm state with a live `git log --oneline` / `git status`
before believing any "X is done / pending" claim.

### 2. Explore the real files before designing
Read the actual artifacts the plan will touch and the closest *cousin* already built (e.g. read
`agents/verifier.md` as the model for a hook's logic, the artifact's `skills/<stage>/references/`
contract — via the `docs/ARTIFACTS.md` index — for the schema the code parses). Design **inline** when you already hold the context — do **not** spawn a cold Plan/Explore
agent that re-derives what you know; that's the expensive path. Spawn an agent only for the one job
that needs *fresh, uncontaminated* context: the plan review (step 4).

### 3. Confirm genuine forks with the user — but only genuine ones
If a decision has **no safe default and changes the artifact**, ask with `AskUserQuestion` and lead
with a recommendation (e.g. a hook's fail-open-vs-fail-closed posture, or a cross-platform runtime). If
a choice has an obvious default, take it and say so — don't ask.

### 4. Dogfood the plan — fresh reviewer **and** hand-review, then converge
This is the core quality move. Run **both**:
- **A fresh-context adversarial reviewer** (a `general-purpose` subagent told to *be* the devloop
  reviewer — have it read and apply the methodology directives in `agents/reviewer.md` § "Review
  methodology"; don't re-list them here, the agent file is the source of truth). Fresh context
  catches what your own is blind to. **Charge it to propose cuts, not only gaps** — a reviewer
  optimizes for its brief, so a brief asking only what is missing returns only additions, and a plan
  fed by such rounds can only grow.
- **Your own hand-review** applying the same directives with project depth the subagent lacks.

**Convergence is the signal — but both passes are the same modality.** Where both independently flag
the same thing, it's real; fold it in and record the dogfood provenance in the plan itself (a short
"Dogfood pass" section) so the next reader sees it was pressure-tested. Caveat: fresh + hand are both
*reading a document*, so convergence can be agreement on a **shared** blind spot — reading never
catches a wrong classification of environmental/runtime state; that needs execution (step 7).

**Stop on the blocking surface, not literal zero.** "Iterate until findings stop" chases an asymptote —
a fresh reviewer can always find one more non-blocking nit (a rigid space, a codename leak). The real
signal is: **blocking findings have stopped AND no new blocking *class* appeared for a round.** Once
that holds, remaining polish is optional; another full round to drive a reviewer to silence is
over-spend.

**The loop's own numbers diagnose it — watch two, and both mean restructure rather than re-run.**
Flat blocking counts across rounds mean wrong altitude, not an unfinished list. **Monotone growth**
across two rounds means the same thing from the other side: folding is adding where it should be
routing or cutting. And the same finding-*class* twice is a wrong method or a branch to cut — **at
two, not "round after round"**, because the third instance costs a full round to learn what the
second already said.

**Determinacy findings are not plan defects — classify them out, don't let them drive the loop.**
For a *mechanical* artifact (a hook, a script, a regex-bearing predicate), "this prose admits two
implementations" is not something the plan can fix: prose specs of mechanical behavior manufacture
such findings indefinitely, so the no-new-class test never fires. Write the artifact and let its
tests settle them — code has exactly one behavior, where a reading round can only ratify a plausible
one. **This reclassifies those findings; it does not end the review.** Design findings in the same
round still gate — a sanctioned-flow denial, a placement error, a file missing from build scope, a
real behavior left uncovered — and are resolved before or during the build, never dropped because
the round was "mostly determinacy".

**Route every finding by destination before folding — sorting by severity alone sends everything to
the plan.** For each finding ask *where the fix lives*: **plan** (a builder would decide wrong
without it) · **code / test** (running it settles the question) · **discovery step** (a missed call
site means the sweep is unclosed — that is the build's job, not a plan line) · **provenance** (the
finding is a record, not a decision). **The default is not-plan.** A plan grows only by lines that
change a decision; routing the rest out is what stops folding from being a ratchet, since "fold it
in" otherwise means "add text" every single time.

### 5. Hunt the recurring finding-classes explicitly
Two classes produce most real findings — check them deliberately every time:
- **Parallel-treatment / cross-artifact consistency.** Like items must be treated alike. (Example: a
  predicate that failed *open* on an ambiguous parse but *closed* on an ambiguous lookup — same
  invariant, opposite handling.) An unjustified asymmetry between structurally-parallel things *is* the
  defect. **To *close* a consistency sweep, enumerate — don't grep.** A completeness claim over a
  token-grep is unreliable: the greps share the author's blind spot, so a term reworded as a gloss (an
  "import"-worded line the `--from` grep never hit) is silently missed, and each review round finds
  "one more stale sibling" without ever converging. That streak is the tell that the *method*, not the
  artifact, is wrong. Instead list **every** mention of the artifact/contract and classify each
  (in-scope / umbrella / origin-agnostic / out-of-scope) to a **zero remainder** — enumeration closes
  in one pass what grep-and-eyeball chases across five. For any NEW name/marker/path the plan mints,
  check it against the repo's existing reserved-name rosters and naming conventions before pinning
  it — a namespace collision is the cheapest blocker to catch at naming time and the costliest to
  find live.
- **Verify-don't-trust.** Treat every claim in the plan (and in memory, and in a cited `file:line`) as
  a hypothesis to confirm against the file — grep the markers, run `git log`, read the actual built
  artifact instead of assuming greenfield.

### 6. Break your own assumptions on pushback; research authoritative sources before re-deciding
When the user contradicts you, **do not re-guess** (e.g. "node is guaranteed" → pushback → WebFetch the
official docs: *no* runtime is guaranteed). Being wrong twice is fine **if** each correction is grounded
in an authoritative source, not a fresh assumption. Third-party blogs ≠ authority; prefer
`code.claude.com/docs`.

### 7. Validate the plan against the design idea + the real target — add the guard test
Before calling a plan review-ready (especially a *port/convert* plan a later session grades a build
against): re-read it adversarially one more time against (a) the design principle it serves and (b) the
exact reference it ports. The highest-value catches live here (e.g. a blanket `try/catch → exit 0`
fail-open that silently contradicts the reference's *fall-through-to-deny*, and would break the core
behavior while passing the existing test suite).

**The best validation output is a guard test:** the ONE fixture a faithful-looking-but-wrong build
would fail (e.g. "`feat(foo)` as the first-ever commit, empty `git log` → DENY" when none of the
existing fixtures exercise an empty log). When the build *is* a validator/lint, state the **coverage
property** the suite must hold ("every enforced rule has a FAIL fixture"), **never the fixture list
itself** — a prose matrix can never be shown complete, and it is the suite, not a reading round, that
proves the property. Name the pitfalls a new runtime reintroduces (sync stdin, flush-before-exit, path
separators, spawn-failure degradation) so the reviewer has a checklist.

**When the plan's logic branches on environmental state** (git remote present/absent, unborn HEAD,
dirty tree, path separators), *run that branch logic in isolation against each case before
review-ready* — do not settle for another read. A reading review ratifies a plausible-but-wrong
classification (a plan lumping "no remote" with "no base branch" survived four reading reviews and
broke only on execution).

**But isolation alone is a trap when the feature's own outputs feed the signal:** also run the case
where the feature's *own* artifacts generate the environmental state — a dirty-tree check tripped by
the very untracked markers the pipeline drops — which a synthetic isolated fixture (a lone `dirty.txt`)
sails past; only a run where the system's own state produces the signal exposes it.

---

## Reflexes that make it work (the invariants under the steps)
- **Every round ends with a trim, not just a fold — the loop needs a subtractive half.** Folding is
  additive by construction, so a loop with no removal step can only ratchet upward however good its
  altitude principle is. After routing (step 4), delete what the fold made redundant, and if the
  round still added more lines than it removed, say why in one line. An unexplained net gain two
  rounds running is the growth signal above.
- **Fold findings, then re-validate — refinement introduces new staleness.** Every edit pass can rot a
  premise, so after folding, re-read for what the edits broke.
  - After **any** fold that adds or changes contract content (not pure typo/wording), re-run the
    **fresh** reviewer, not just a self re-read — the re-read shares the blind spot that wrote the
    fold.
  - "Additive" folds break guards too: a fold that only *added* sections still broke its own worked
    example and left a safety claim unenforced. Self-review missed it twice; only a fresh pass caught
    it.
  - A fold that **reverses or drops** a mechanism owes an immediate enumeration sweep of the doc for
    every mention of the dropped mechanism — a stale bullet elsewhere still asserting the old design
    is the commonest residue (a whole review round's only blocker has been exactly this) — **and for
    every sibling arm that branches on the state the fold changed**: interaction residue outlives
    mention residue (two consecutive rounds' blockers have been exactly this).
- **Fresh means a NEW agent, not the same reviewer resumed — a reviewer that authored a suggestion
  is no longer independent.** Resuming one reviewer across many rounds (SendMessage) keeps its context
  cheaply, but once it has *proposed* fixes it re-reads and ratifies its own wording.
  - In a 12-round bug-lane dogfood, a blocking AC-polarity defect (the `AC-1` stated the *bug*, so
    GREEN was reached by keeping the bug) survived **six** rounds under the same resumed reviewer and
    fell in one pass to a freshly-spawned agent. Spawn a new-context reviewer for the load-bearing
    folds, and never let a reviewer grade the wording it authored.
  - **Corollary — use a reviewer tier at least the session model for load-bearing audits.** A cheaper
    tier's "looks clean" isn't trustworthy for a claim you'll act on: a Sonnet re-audit of a merged PR
    dismissed a real gate-disabling regression an Opus pass caught.
- **When findings concentrate on one optional branch, cut it — don't keep patching.** If round after
  round the blocking findings cluster on one part (bug lane: ~25 of ~27 on the verifier-less inline
  path, while the other arm produced zero and needed no new code), the branch is the problem, not the
  patches. Deleting it made three then-blocking findings *dissolve*. Cutting beats patching when the
  cut branch is optional to the slice's stated value. (Seen twice: the bug-lane inline path, and
  5a.2's multi-slice split — two fresh rounds put every blocking finding on the split-under-drive
  branch, and cutting it to a drive-free home dissolved them all.)
- **Verify a premise before you capture the design on it.** A re-target or design edit made on a
  *summary* (a scout report, a memory note) that contradicts the tracked source-of-record is a wrong
  turn you then have to reverse — worse once it's written into a draft or pitched to the user as a
  recommendation. Order: confirm the premise against the primary source (the design-of-record, the
  actual agent/contract file) → *then* edit and present. Reading `agents/learner.md` reversed an
  absorb-target re-target built on an incomplete scout summary that contradicted ARCHITECTURE — after
  it was already in a draft and recommended to the user. The verify step the loop already contains
  (step 2, primary sources) belongs *before* the capture, not after.
- **Trace an invented cross-stage signal against the consuming stage's real call site before you spec
  it.** The primary-source reflex above lapses silently on the parts you *invent* — there is no
  source-of-record to contradict, so nothing prompts the check, yet the invented mechanism is where
  rigor is lowest *and* stakes are highest (no existing test guards it).
  - The 5a.2 plan speced a drive→discuss `driven` suppression token before reading how drive actually
    invokes discuss — it passes no token, keeping discuss interactive under attended drive. Two fresh
    reviewers then found the attended-drive hole that reading drive's discuss invocation first would
    have shown, and it forced the split-under-drive cut.
  - **Order:** for any new signal/token/marker crossing a stage boundary, read the emitter's *and*
    consumer's actual invocation → confirm it is parseable, strip-before-slugify-safe, and honored on
    **every** branch (not just the headless-degrade one — and on the marker-resume entry path, where
    a positional gate silently un-fires) → *then* write it into the plan.
- **Scale the loop to the change's risk — the rigor isn't uniform.** The full apparatus (parallel
  builders, multiple fresh-review rounds, live smoke) is proportionate for a safety gate or a
  load-bearing contract, and over-spend for low-risk prose. Match it to blast-radius: a silent-fail-open
  gate earns every round; a doc-string edit does not. Under-spending on the gate is the dangerous
  error, but uniformly over-spending is the common one.
- **Deliberate ≠ accidental.** A gap the artifact explicitly justifies (a marker, an out-of-scope note)
  is not a finding. Don't flag reasoned simplifications; do flag silent ones.
- **Plan at decision altitude; the prune test follows from it.** A plan states decisions, seams, and
  the properties a build must satisfy — not vocabulary lists, fixture matrices, exact flags, or a
  roster of which helper owns which call site. **If a line would be settled by running the code, it
  belongs in the code.** Record what's *explicitly NOT done* and why. Drift above this line reads as
  rigor while manufacturing non-design findings; the routing and trim steps in the loop are what
  enforce it, because a principle alone never has. devloop's own `planner` is the reference: tasks
  with `covers=`/`deps=`/tags, test authorship left to implement.
- **Ponytail on the design too** — prefer the change that removes dependencies; laziest faithful
  solution wins.

## Done = review-ready
A plan is ready to hand off when: every factual claim is grounded in a live file; the dogfood pass
(fresh + hand) is recorded with findings folded in; the parallel-treatment and verify-don't-trust
sweeps ran; explicitly-not-doing is stated; and — for a build/convert plan — a guard test exists that a
wrong-but-green build would fail. Then a separate session can grade the build against the plan with
nothing left to interpret. Don't auto-build the moment a plan is approved when its own scope defers the
build to a later session — honor it (brainstorm-before-build).
