# ROADMAP.md — artifact contract

- **Purpose:** lean cross-feature index driving multi-feature ordering and dependency awareness.
- **Location:** project root · **Durability:** DURABLE.

```markdown
# Roadmap

| slug | status | goal | risk | depends | Boundary |
|------|--------|------|------|---------|----------|
| auth | active | token-based login | med | [] | auth only; no RBAC |
```

**Writer discipline:** the **file** is created only by `init` (single file-creator); rows are
minted by `spec` (`active`) and a scaffolding adapter (e.g. `decompose`, `adopt`) (`planned`, for a
split or import), **updated by `spec`**, and each row's `status` flipped by `spec` and `ship`. Allowed
`status` values: `planned` → `active` → `shipped`. A `planned` row is seeded when a feature is
decomposed or imported into sub-slices not yet driven. `spec` flips `planned` → `active` on the
first drive of that slug; `ship` flips `active` → `shipped`.

**Definition of Done:**
- [ ] One row per known feature; `depends` entries reference real slugs.
- [ ] Each row's Boundary states the scope edge the SPEC must respect.
