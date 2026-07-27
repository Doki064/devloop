# CONSTITUTION.md — artifact contract

- **Purpose:** the project's thin, non-negotiable principles every stage respects.
- **Location:** `.devloop/CONSTITUTION.md` · **Durability:** DURABLE.

```markdown
# Constitution

1. <principle — testable as discipline, e.g. "All behavior lands via a failing test first">
2. <principle>
```

**Writer discipline:** three writers, one creator. `init` creates the file — autonomous mode writes
the minimal default (the single TDD principle, already hook-enforced), interactive mode proposes a
default set for the user to confirm/edit. `learn` merges evidence-backed proposals into an existing
file. `adopt` appends attended-confirmed principles seeded from a prior framework's constitution/
constraints doc. Only `init` ever creates the file.

**Retention directive (optional principle):** a project that wants pipeline process docs
(INTENT/RESEARCH/PLAN/VERIFY/REVIEW/ASSUMPTIONS) committed and kept in git writes the exact
principle line `Process docs: keep` (plain or `N.`-numbered — no bullet, no bold, no trailing text;
drive and ship detect it with one deterministic case-insensitive check). Absent or silent is the
default: process docs stay untracked and ship archives them to machine-local `.devloop/archive/`
post-push.

**Definition of Done:**
- [ ] Principles are enforceable as discipline (a stage/gate can honor or check them), not prose dumps.
- [ ] Thin and forward-looking — no file-by-file rules (those belong in a linter/hook).
