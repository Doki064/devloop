# IMPORT.md — artifact contract

Foreign-spec import provenance: the `--from <path>` source snapshot discuss reads at triage time,
plus the AC-coverage mapping spec re-authors from it. Two single-writer sections, same
per-section-single-writer discipline as INTENT.md.

- **Purpose:** import provenance — the source doc's own path + a content snapshot, and how devloop's
  re-authored ACs cover the source's ACs. The snapshot is the re-import diff base a later re-import
  compares against to detect upstream drift.
- **Location:** `specs/<slug>/IMPORT.md` · **Durability:** DURABLE (tracked, retained on ship, never
  archived).
- **Writers:** discuss writes `## Source` (this slice); the import step writes `## Source` instead,
  for a split-slice import (5a.2, deferred — not built this slice). spec writes `## AC mapping`.
  Single writer per section.

```markdown
# Import: <feature name>

## Source
<--from path>

<snapshot of the source content, as read>

## AC mapping
- **AC-1 ← AC-2:** narrowed
- **AC-2 ← AC-3:** covered
- **AC-3 ← AC-5:** out-of-repo
```

**`## Source` fields:** the literal `--from` path, then the source content snapshotted verbatim (or
a faithful excerpt for a large source) — this is the byte base a later re-import diffs against to
detect upstream drift.

**`## AC mapping` row form is NORMATIVE** — drive's safety gate greps this heading and row form
byte-exact; a drift breaks the gate. One row per source AC:
`- **AC-<devloop-n> ← <source-ordinal>:** <state>`, where `<source-ordinal>` is the source AC's own
identifier exactly as it appears in the source (its own `AC-N` label, or a plain sequence number if
the source ACs are unlabeled), and `<state>` ∈ `covered` | `narrowed` | `out-of-repo`. Worked
example: `- **AC-1 ← AC-2:** narrowed`.
- `covered` — the devloop AC fully carries the source AC's behavior.
- `narrowed` — the devloop AC carries only part of the source AC; spec records why the rest was
  dropped under SPEC `## Out of scope`, and drive's import gate (drive step 2a) surfaces this row to a
  human before plan (spec does not prompt itself — it can't headless).
- `out-of-repo` — the source AC describes behavior outside this repo's scope; recorded, never
  silently dropped.

**Definition of Done:**
- [ ] `## Source` present: the `--from` path plus a content snapshot.
- [ ] `## AC mapping` present once spec has run: one row per source AC, exact row form, `<state>`
      in-enum.
- [ ] No source AC silently absent from `## AC mapping` — every source ordinal accounted for.
