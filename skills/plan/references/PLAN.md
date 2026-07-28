# PLAN.md — artifact contract

- **Purpose:** turns the SPEC into an executable, traceable task breakdown.
- **Location:** `specs/<slug>/PLAN.md` · **Durability:** EPHEMERAL (archived on ship).
- **Grouping unit is the feature, not a tier inside PLAN:** PLAN stays a flat, feature-scoped task
  list; grouping/sequencing lives one tier up in ROADMAP (`depends`/`Boundary`), never as a phase
  tier inside PLAN — if a feature's scope outgrows one coherent PLAN, tighten its ROADMAP Boundary
  and split the feature.

```markdown
# Plan: <feature name>

## Summary
<approach in 2–3 sentences>

## Technical context
- Language/deps: <...>
- Test command: <the project's FULL test suite — never a feature-scoped filter (single file, `-k`/`--grep`); the full suite is the pipeline's durable cross-feature memory>
- Constraints: <from SPEC>

## Constitution check
<PASS | FAIL> — <one line per relevant CONSTITUTION principle and how the plan honors it>

## Tasks
- **T1** [tdd] scope=`auth` deps=[] covers=[AC-1,AC-2]: Implement token verification
- **T2** [standard] scope=`config` deps=[] [P] covers=[AC-3]: Add config loader
- **T3** [tdd] scope=`login` deps=[T1] covers=[AC-4]: Wire /login to verify_token

## Retired tasks
- (was T4) email_sender: superseded by re-plan — merged into T1's token verification

## Complexity tracking
<empty = good; else one row per deviation from the simplest approach + its justification>

## Coverage gaps
<none | AC-N: reason it cannot be mapped to a task>
```

Task fields: stable `T<N>` id (`T1`, `T2`, … — persists across re-plans, never renumbered; see Id
revision below) · `[tdd|standard]` tag · `` scope=`<token>` `` (the commit scope the TDD hook matches,
e.g. `test(auth)`→`feat(auth)`) · `deps=[T-ids]` · optional `[P]` parallel marker · `covers=[AC-ids]`
for the trace matrix. `## Retired tasks` is OPTIONAL — append-only, never pruned; archived with the
PLAN on ship; the heading must be byte-exact.

**Id revision — whenever a prior `PLAN.md` already exists at invocation, in ANY mode (not only
re-plan):**
- A surviving task keeps its `T<N>` id and its `scope=` token; ids are never renumbered.
- A dropped task's id **retires** into `## Retired tasks` (append-only, never pruned) instead of
  being reused.
- New tasks take the **next free id above the highest id ever used**, live or retired (whole-file
  scan).
- **Scope is the identity anchor.** Same id + a different `scope=` is a rebind (violation); dropping
  a task's `scope=` under the same id is a violation too. Flipping `[tdd]`→`[standard]` keeps the
  `scope=` token (legal on a standard task — see T2 above) or retires the id and mints a new one; a
  cosmetic scope fix is not exempt from the rebind rule (lint has no git to tell cosmetic from real).
- **Retirement is terminal.** A retired id is never restored — re-plan the work under a fresh id
  above the high-water mark.
- Retiring a task requires re-covering its `covers=` ACs in another task (or parking them under
  `## Coverage gaps`) and updating every dependent — no live `deps=` may cite a retired or
  nonexistent id.

**Definition of Done:**
- [ ] Every SPEC `AC-N` appears in some task's `covers=` (else listed under Coverage gaps), and every `covers=` id is a real SPEC `AC-N` (byte-checked: `intent-lint … stage=plan`).
- [ ] Every `tdd` task has a `scope=` token; deps are acyclic and reference real `T<N>` ids.
- [ ] Task ids follow Id revision above (byte-checked: `intent-lint … stage=plan`): a surviving id
  keeps its `scope=`, a dropped id retires under `## Retired tasks` instead of being reused, and new
  ids sit above the highest ever used.
- [ ] `## Retired tasks` entries, if any, carry no machine token — no `` scope=` ``, `covers=[`,
  `deps=[`, bolded `**T<N>**`, or `D<N>` (byte-checked: `intent-lint … stage=plan`). The `D<N>` ban is
  boundary-less: it matches any `D`+digits substring, mirroring the D-join's matcher — `SCHED3` also
  trips it (`D3` inside `SCHED3`), so spell decisions out in retired prose instead of using a
  `D`-then-digits token.
- [ ] Constitution check is PASS.
- [ ] Each Complexity-tracking entry has a justification (empty section is the good case).
- [ ] Each task is sized to fit one context window (coherence-cliff law).
