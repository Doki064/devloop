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

````markdown
# Import: <feature name>

## Source
<source reference>

```
<snapshot of the source content, as read>
```

## AC mapping
- **AC-1 ← AC-2:** narrowed
- **AC-2 ← AC-3:** covered
- **(none) ← AC-5:** out-of-repo
````

**`## Source` fields:** the source reference, then the source content. The reference is usually a
single line (an import path, or a seed's path or inline-content marker) but may be **multi-part** — a
scaffolding adapter composing a seed from more than one upstream file lists each path on its own line,
optionally followed by a `source ACs: <ID>, <ID>, …` roster line naming the ordinal set (normative
precedence defined under `## AC mapping` below), e.g.:
```
.planning/ROADMAP.md ### Phase 11
.planning/REQUIREMENTS.md
source ACs: SKIL-06, SKIL-07
```
Then the source content, snapshotted verbatim (or
a faithful excerpt for a large source) — this is the byte base a later re-import replaces (its prior
value in git history is the durable inter-import diff). The snapshot body is always wrapped in a
**fenced code block**, so `## Source` contains no raw `^## ` lines: fencing preserves the bytes
verbatim while keeping this file's two-section `^## ` boundary intact for every reader (spec's
section read, drive's 2a `section-match.mjs` section read, a re-import's replace-in-place). An
unfenced source heading
ends the section early and silently truncates the snapshot.

**`## AC mapping` row form is NORMATIVE** — drive's safety gate matches this heading and the `<state>`
token byte-exact via `section-match.mjs`'s named checks; a drift breaks the gate. One row per source AC:
`- **AC-<devloop-n> ← <source-ordinal>:** <state>`, where `<devloop-n>` is the covering devloop AC's
number for `covered`/`narrowed`, or the literal `(none)` for `out-of-repo` (no devloop AC is minted
for out-of-scope behavior); `<source-ordinal>` is the source AC's own identifier exactly as it
appears in the source — its own `AC-N` label, a plain sequence number if the source ACs are
unlabeled, or a labeled ID from the source's own scheme (e.g. `SKIL-06`); and `<state>` ∈ `covered` |
`narrowed` | `out-of-repo`. The gate matches on `<state>`, not the LHS, so an `out-of-repo` row with a
`(none)` left side still trips it. Worked examples: `- **AC-1 ← AC-2:** narrowed`,
`- **AC-3 ← SKIL-06:** covered`, and `- **(none) ← AC-5:** out-of-repo`.
- `covered` — the devloop AC fully carries the source AC's behavior.
- `narrowed` — the devloop AC carries only part of the source AC; spec records why the rest was
  dropped under SPEC `## Out of scope`, and drive's import gate (drive step 2a) surfaces this row to a
  human before plan (spec does not prompt itself — it can't headless).
- `out-of-repo` — the source AC describes behavior outside this repo's scope; no devloop AC is
  minted (the LHS is `(none)`), the row is recorded never silently dropped, and drive's import gate
  surfaces it to a human before plan, exactly as `narrowed` is.

**Precedence when a `## Source` reference line carries a `source ACs:` roster** (a seed's own
ordinal-set declaration): that roster **is** the ordinal set for `## AC mapping` — one row per listed
ID, nothing added or dropped. Other numbered content elsewhere in the snapshot (e.g. a numbered
Success Criteria list) is context for re-authoring, never an additional ordinal to map. A reference
line with no `source ACs:` roster (a whole-source `--from` import, or a decomposition seed with no
such line) falls back to the source's own AC labels/sequence as before.

On a re-import the mapping covers exactly the **revised** source's ACs: a source AC the revision
removed has no row. If it had a covering devloop AC (`covered`/`narrowed`), spec withdraws that AC
to SPEC `## Out of scope`; if it was `out-of-repo` (no devloop AC was ever minted for it), it
simply has no row — nothing to withdraw.

**Definition of Done:**
- [ ] `## Source` present: the source reference plus a content snapshot, the snapshot body fenced (no
      raw `^## ` line inside the section).
- [ ] `## AC mapping` present once spec has run: one row per source AC, exact row form, `<state>`
      in-enum.
- [ ] No source AC silently absent from `## AC mapping` — every source ordinal accounted for.
- [ ] Exactly one `## Source` and exactly one `## AC mapping` section (a re-import/re-spec replaces in
      place, never appends). An appended `## AC mapping` duplicate lets drive's 2a section-match read
      the stale prior section; an appended `## Source` duplicate lets spec re-author from the stale first
      snapshot — both silent-pass a divergence.
