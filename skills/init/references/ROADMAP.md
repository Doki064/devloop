# ROADMAP.md — artifact contract

- **Purpose:** lean cross-feature index driving multi-feature ordering and dependency awareness.
- **Location:** project root · **Durability:** DURABLE.

```markdown
# Roadmap

| slug | status | goal | risk | depends | Boundary |
|------|--------|------|------|---------|----------|
| auth | active | token-based login | med | [] | auth only; no RBAC |
```

**Writer discipline:** the **file** is created only by `init` (single file-creator); **rows** are
minted and updated by `spec`, and each row's `status` is flipped by `ship`. Allowed `status` values:
`active` (minted by spec) → `shipped` (flipped by ship). `planned` is deliberately absent until
feature imports land.

**Definition of Done:**
- [ ] One row per known feature; `depends` entries reference real slugs.
- [ ] Each row's Boundary states the scope edge the SPEC must respect.
