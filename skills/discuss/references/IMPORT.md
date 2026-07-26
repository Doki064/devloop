# IMPORT.md — artifact contract

Foreign-spec import provenance: the source snapshot (from an import or a seed),
plus the AC-coverage mapping spec re-authors from it. Two sections, one writer per (slug, section) —
same per-section-single-writer discipline as INTENT.md.

- **Purpose:** import provenance — the source doc's own path + a content snapshot, and how devloop's
  re-authored ACs cover the source's ACs. The snapshot is the base a later re-import replaces. Its
  prior value stays in git history as the durable inter-import diff (there is no automated diff step).
- **Location:** `specs/<slug>/IMPORT.md` · **Durability:** DURABLE (tracked, retained on ship, never
  archived).
- **Writers:** discuss writes `## Source` for a whole-source `--from` import; a scaffolding adapter
  (e.g. `decompose`, `adopt`) writes `## Source` for a seed — a split's subset, or a whole foreign
  spec. spec writes `## AC mapping`. One writer per (slug, section) — discuss or the adapter writes a
  given slug's `## Source`, never both. On a re-import/re-spec each writer **overwrites its own prior
  section in place** — the file carries exactly one `## Source` and one `## AC mapping`, never an
  appended duplicate.

```markdown
# Import: <feature name>

## Source
<source reference>

<snapshot of the source content, as read>

## AC mapping
- **AC-1 ← AC-2:** narrowed
- **AC-2 ← AC-3:** covered
- **AC-3 ← AC-5:** out-of-repo
```

**`## Source` fields:** the source reference (an import path, or a seed's source
reference — a path or an inline-content marker), then the source content snapshotted verbatim (or
a faithful excerpt for a large source) — this is the byte base a later re-import replaces (its prior
value in git history is the durable inter-import diff).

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
- [ ] `## Source` present: the source reference plus a content snapshot.
- [ ] `## AC mapping` present once spec has run: one row per source AC, exact row form, `<state>`
      in-enum.
- [ ] No source AC silently absent from `## AC mapping` — every source ordinal accounted for.
- [ ] Exactly one `## Source` and exactly one `## AC mapping` section (a re-import/re-spec replaces in
      place, never appends). An appended `## AC mapping` duplicate lets drive's 2a `sed` grep the stale
      prior section; an appended `## Source` duplicate lets spec re-author from the stale first
      snapshot — both silent-pass a divergence.
