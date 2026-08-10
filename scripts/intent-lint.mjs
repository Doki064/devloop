#!/usr/bin/env node
// devloop intent-lint — deterministic lint for the INTENT.md / ASSUMPTIONS.md / RESEARCH.md / SPEC.md
// artifact contracts (skills/discuss/references/{INTENT,ASSUMPTIONS}.md, skills/research/references/RESEARCH.md,
// skills/spec/references/SPEC.md). First arg is the INTENT.md
// path; the sibling files are derived as `dirname(intent)/<FILE>`. Checks the byte-checkable rules the
// schemas pin — no semantic judgment:
//   • the 13 INTENT/ASSUMPTIONS rules (Goal/Coverage/Questions/Answers shape + the ASSUMPTIONS
//     rejected-alternative, link-resolution, and [irreversible] propagation rules),
//   • the 3 bug-lane ## Assessment rules (presence-gated on the section — absent section is today's
//     behavior, byte-identical): all five fields (verdict/severity/confidence/blast-radius/route)
//     present with an in-enum VALUE TOKEN (trailing prose after the token, e.g. blast-radius's
//     ` — <evidence>` clause, is not part of the enum match); at most one ## Assessment section per
//     file, each heading byte-exactly `## Assessment` (the block is replaced on re-assessment, never
//     appended, and a suffixed heading would break drive's prefix sed); and blast-radius carries its
//     ` — <evidence>` clause for BOTH enum values, zero and wider,
//   • the RESEARCH.md sibling rules (header mode, Q-id-per-entry, no cross-section duplicate Q,
//     confidence tags, source shape, greenfield-URL, Unanswered risk:), and a stage=research-gated
//     ## Evidence Against presence check (heading only — no per-Q coverage), and
//   • the stage=spec duplicate-AC-N rule (SPEC.md's ## Acceptance criteria section only: two or
//     more bullets carrying the same **AC-<N>** ID → one violation per duplicated ID), and
//   • the stage=plan coverage rules (every SPEC **AC-N** appears in some PLAN task's `covers=[…]`
//     or under PLAN's ## Coverage gaps; every id inside a `covers=[…]` is a real SPEC AC), and
//   • the stage=plan D-join (every INTENT **D-N** in ## Decisions appears as a token in SPEC.md OR
//     PLAN.md — byte-loose like the Q-join). At stage=plan, NOT stage=spec: a decision may legitimately
//     surface only at plan altitude, so a spec-seam check would false-fail; plan is the last mechanical
//     gate before implement. No dup-D-N rule (dup-tolerant set — same asymmetry as the no-dup-Q rule).
//   • the stage=plan T-id continuity rules: in-file checks that always run
//     (duplicate live T-ids, a live id also retired, dangling deps=[], and ## Retired tasks' typo-proof
//     heading + section-scoped machine-token ban), plus fail-open snap-diff checks against
//     `.devloop/state/<slug>.plan.snap` (the last PLAN.md that passed this lint) — rebind, scope-anchor
//     removal, unretired drop, retired-ledger erasure, and the high-water-mark rule for new ids. A
//     missing/unreadable/zero-task snap skips the snap-diff checks silently (nothing to diff against).
//     SNAP SEAT: the snap is machine state and lives at the MAIN root, never on a feature branch/worktree
//     — so its path must never be derived from the INTENT path (which is FR-seated under worktree mode).
//     The optional 3rd `lint()` param / CLI `snap=<path>` token lets a caller pass the snap's real
//     location explicitly; omitted (the default), the path is derived from the INTENT dir as before —
//     correct only for in-tree (non-worktree) runs, which is what every existing suite leg exercises.
// SOURCE PARSE: a RESEARCH finding's source is the segment after the LINE's LAST ` — ` (answer prose may
// contain interior spaced em dashes — use lastIndexOf/split().pop(), never split()[1]). The ASSUMPTIONS
// basis rule keeps its FIRST-split semantics (pre-existing, documented, unchanged).
//
// STAGE TOKEN (optional 2nd positional `stage=research|stage=spec|stage=plan`; anything else → usage/exit
// 1): each terminal join fires only for the stage that owns satisfying it. SNAP TOKEN (optional 3rd
// positional `snap=<path>`, stage=plan only, malformed → usage/exit 1): see the SNAP SEAT note above.
// Rationale: discuss may re-run
// and add new Qs after RESEARCH/SPEC already exist; a presence-gated join would wedge discuss's self-check
// loop on files it doesn't own, so the RESEARCH/SPEC/PLAN joins are gated to their owning stage, not to
// file presence. The RESEARCH entry-shape rules above stay presence-gated (RESEARCH exists → check). The
// stage=plan gate reads PLAN + SPEC (both required inputs) to check the AC→task trace matrix.
//
// EXIT-CODE DEVIATION from the sibling scripts (which exit 0 and print a verdict): this is a GATE, so it
// exits by outcome, not by "did I run" — 0 clean, 1 on any violation OR a missing INTENT.md OR a usage
// error; NEVER 2. A hook/CI can chain it on exit code without parsing stdout. Crucially a MISSING
// INTENT.md is exit 1 (`missing file` message), not a clean pass — a lint that passes on absent input
// lets a broken write look green. Absent siblings are a clean skip when optional; when a stage token
// requires the file(s) it reads (research→RESEARCH, spec→SPEC, plan→PLAN+SPEC), an absent file is a
// `missing file` violation.
import fs from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const CATEGORIES = ['goal', 'scope', 'success-criteria', 'constraints', 'integration-surface', 'edge/failure'];
const MAX_QUESTIONS = 10;
const BASIS_SEP = ' — '; // space + em dash + space (distinct from the `(—)` no-Q marker)

// Body lines of the section whose heading sits at `idx`: up to the next `## ` header (or EOF).
function sectionAt(lines, idx) {
  const out = [];
  for (let i = idx + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out;
}

// Lines of the `## <heading>` section: from the heading to the next `## ` header (or EOF). null = absent.
function section(lines, heading) {
  const idx = lines.findIndex((l) => l.trim() === heading);
  return idx === -1 ? null : sectionAt(lines, idx);
}

// Parse a markdown table row `| a | b | c |` into trimmed cells (leading/trailing pipe dropped).
function cells(line) {
  const parts = line.split('|');
  return parts.slice(1, -1).map((c) => c.trim());
}

function parseQuestion(line) {
  const id = line.match(/\*\*Q(\d+)\*\*/);
  if (!id) return null;
  const firstBracket = line.match(/\*\*Q\d+\*\*\s+\[([^\]]+)\]/);
  const split = line.match(/split="([^"]*)"/);
  const route = line.match(/route=(\w+)/);
  return {
    id: `Q${id[1]}`,
    category: firstBracket && firstBracket[1] !== 'irreversible' ? firstBracket[1] : null,
    hasRoute: line.includes('route='),
    route: route ? route[1] : null,
    hasAffects: line.includes('affects='),
    split: split ? split[1] : null,
    irreversible: /\[irreversible\]/.test(line),
  };
}

// Read a file, returning null when absent/unreadable (for the optional siblings).
function tryRead(path) {
  try {
    return fs.readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

// An "entry" is a section line starting with `- ` (trimmed). Returns its Q-id (`Q<N>`) or null.
function entryQid(line) {
  const m = line.match(/\*\*Q(\d+)\*\*/);
  return m ? `Q${m[1]}` : null;
}

// Bolded **AC-N** ids inside SPEC.md's `## Acceptance criteria`, in order, with repeats. The single
// AC-extraction the stage=spec dup-check and the stage=plan coverage-check both read: only the
// `**AC-N**` bullet form counts, so unbolded `(was AC-N)` withdraw notes and indented `e.g.` /
// `(amended: …)` sub-lines are invisible here, exactly as they are to every other AC consumer.
function specAcIds(specText) {
  const ids = [];
  for (const line of section(specText.split(/\r?\n/), '## Acceptance criteria') || []) {
    const m = line.match(/\*\*AC-(\d+)\*\*/);
    if (m) ids.push(`AC-${m[1]}`);
  }
  return ids;
}

// ---- T-id continuity (stage=plan only) ----

// Bolded live tasks from a `## Tasks` section (already section()-sliced): id (`T<N>`), scope
// (backticked token or null), and deps — parsed from THIS bullet line only (a wrapped continuation
// line carries no further scope=/deps=/covers= tokens of its own, byte fact: multi-line tasks are
// real). deps=[...] is comma-split/trimmed/filtered to `/^T\d+$/` (mirrors the covers= idiom below;
// an empty `deps=[]` yields `[]`, not a stray empty-string element).
function parseTasks(taskLines) {
  const tasks = [];
  for (const line of taskLines) {
    const m = line.match(/^\s*-\s+\*\*T(\d+)\*\*/);
    if (!m) continue;
    const scopeM = line.match(/scope=`([^`]*)`/);
    const depsM = line.match(/deps=\[([^\]]*)\]/);
    const deps = depsM ? depsM[1].split(',').map((s) => s.trim()).filter((s) => /^T\d+$/.test(s)) : [];
    tasks.push({ id: `T${m[1]}`, scope: scopeM ? scopeM[1] : null, deps });
  }
  return tasks;
}

// `(was T<N>)` retirement notes ANYWHERE in the file — section-placement-agnostic (P-T8(ii) below
// checks placement separately; P-T2/P-T6 read retired ids regardless of where they landed).
function parseRetiredIds(lines) {
  const ids = [];
  for (const line of lines) {
    const m = line.match(/^\s*-\s+\(was T(\d+)\)/);
    if (m) ids.push(`T${m[1]}`);
  }
  return ids;
}

// P-T8(iii)'s machine-token ban: description-only (never quotes the matched substring — a verbatim
// quote could be pasted back into the ledger, R4).
const RETIRED_BAN = [
  { test: (l) => l.includes('scope=`'), desc: 'a backticked scope token' },
  { test: (l) => l.includes('covers=['), desc: 'a covers=[ ] list' },
  { test: (l) => l.includes('deps=['), desc: 'a deps=[ ] list' },
  { test: (l) => /\*\*T\d+\*\*/.test(l), desc: 'a bolded T-id' },
  { test: (l) => /D\d+(?!\d)/.test(l), desc: 'a D-id token' }, // boundary-less, matches e.g. "SCHED3"
];

// Returns the violations array (empty = clean). The missing-INTENT case is distinguishable: a single
// violation whose message contains `missing file`. `snapPath` (optional) is the explicit location of
// the plan.snap — see the SNAP SEAT note above; falsy/absent falls back to the derived-from-INTENT-dir
// path (today's behavior, correct only in-tree).
export function lint(intentPath, stage, snapPath) {
  let intentText = null;
  try {
    intentText = fs.readFileSync(intentPath, 'utf8');
  } catch {
    // stage=plan runs the PLAN/SPEC-only checks below even with INTENT.md absent (a no-INTENT,
    // all-Clear feature, A3). Every other stage, and the bare/stage-less call, keep today's
    // fail-closed missing-file exit (a leak here would BLOCK every auto resume; doctor's call site
    // is stage-less).
    if (stage !== 'plan') return [`${intentPath}: missing file`];
  }

  const violations = [];
  const lines = intentText !== null ? intentText.split(/\r?\n/) : [];
  let questions = [];
  let qids = new Set();
  let answerQids = new Set();

  if (intentText !== null) {

  // Rule 1: ## Goal present with non-empty body.
  const goal = section(lines, '## Goal');
  if (goal === null || goal.every((l) => l.trim() === '')) {
    violations.push('INTENT.md: ## Goal section missing or empty');
  }

  // Rules 2 & 3: Coverage table — one row per taxonomy category; Partial/Missing rows need a note.
  const coverage = section(lines, '## Coverage') || [];
  const seen = new Set();
  for (const line of coverage) {
    if (!line.trim().startsWith('|')) continue;
    const c = cells(line);
    const [category, status, note] = [c[0], c[1], c[2]];
    if (!CATEGORIES.includes(category)) continue; // header / separator / stray row
    seen.add(category);
    if ((status === 'Partial' || status === 'Missing') && (!note || note === '')) {
      violations.push(`INTENT.md: Coverage row '${category}' is ${status} with an empty note`);
    }
  }
  for (const category of CATEGORIES) {
    if (!seen.has(category)) violations.push(`INTENT.md: Coverage missing category '${category}'`);
  }

  // Rules 4-9: Questions.
  const questionLines = (section(lines, '## Questions') || []).filter((l) => /^\s*-\s+\*\*Q\d+\*\*/.test(l));
  questions = questionLines.map(parseQuestion);
  if (questions.length > MAX_QUESTIONS) {
    violations.push(`INTENT.md: ${questions.length} questions exceeds the max of ${MAX_QUESTIONS}`);
  }
  const splitCounts = new Map();
  for (const q of questions) {
    if (!q.category) violations.push(`INTENT.md: ${q.id} missing a [category] token`); // rule 5
    if (!q.hasRoute) violations.push(`INTENT.md: ${q.id} missing route=`); // rule 6
    if (!q.hasAffects) violations.push(`INTENT.md: ${q.id} missing affects=`); // rule 7
    if (q.split === null) violations.push(`INTENT.md: ${q.id} missing split="..."`); // rule 8
    else splitCounts.set(q.split, (splitCounts.get(q.split) || 0) + 1);
  }
  for (const [value, count] of splitCounts) { // rule 9
    if (count > 1) violations.push(`INTENT.md: duplicate split value "${value}" across ${count} questions`);
  }

  // Rule 10: every Answers entry references an existing Q-id.
  qids = new Set(questions.map((q) => q.id));
  const answerLines = (section(lines, '## Answers') || []).filter((l) => /^\s*-\s+\*\*Q\d+\*\*/.test(l));
  for (const line of answerLines) {
    const id = `Q${line.match(/\*\*Q(\d+)\*\*/)[1]}`;
    answerQids.add(id);
    if (!qids.has(id)) violations.push(`INTENT.md: Answers references unknown ${id}`);
  }

  // Rules 14-16: ## Assessment (bug-lane triage record; PRESENCE-GATED on the section — absent =
  // not a bug = today's behavior, byte-identical). The block is REPLACED on re-assessment, never
  // appended (skills/discuss/references/INTENT.md), so rule 15 counts headings directly rather than
  // trusting section(), which only ever returns the first block.
  const ASSESSMENT_ENUMS = {
    verdict: ['valid', 'likely-valid-needs-repro', 'invalid'],
    severity: ['low', 'med', 'high'],
    confidence: ['low', 'med', 'high'],
    'blast-radius': ['zero', 'wider'],
    route: ['inline', 'pipeline'],
  };
  // Assessment headings are located PREFIX-shaped (`## Assessment` + a word boundary), matching drive's
  // consumer `sed -n '/^## Assessment/,/^## /p'`. An exact-match-only search would miss a suffixed
  // second heading (`## Assessment (re-assessed)`): rule 15 would count 1, the stale exact block would
  // be the one linted, and drive's sed range would END at the suffixed heading — so the CURRENT verdict
  // is never read and an `invalid` bug walks through both defenses. A LONE suffixed heading would
  // likewise skip all three Assessment rules. No prefix-shaped heading at all = not a bug lane = clean.
  const isAssessmentHeading = (l) => /^## Assessment\b/.test(l.trim());
  const assessmentHeadings = lines.filter(isAssessmentHeading);
  if (assessmentHeadings.length > 1) { // rule 15: at most one ## Assessment section
    violations.push(`INTENT.md: ${assessmentHeadings.length} ## Assessment sections found — at most one allowed`);
  }
  for (const heading of assessmentHeadings) { // rule 15: the heading itself must be byte-exact
    if (heading.trim() !== '## Assessment') {
      violations.push(`INTENT.md: malformed Assessment heading '${heading.trim()}' — must be exactly '## Assessment'`);
    }
  }
  // Validate the block under the EXACT heading when there is one, else the prefix-matched one — so a
  // lone suffixed heading still gets its fields linted rather than skipped.
  const exactIdx = lines.findIndex((l) => l.trim() === '## Assessment');
  const bodyIdx = exactIdx !== -1 ? exactIdx : lines.findIndex(isAssessmentHeading);
  const assessment = bodyIdx === -1 ? null : sectionAt(lines, bodyIdx);
  if (assessment !== null) {
    for (const field of Object.keys(ASSESSMENT_ENUMS)) {
      const fieldLine = new RegExp(`^\\s*-\\s+\\*\\*${field}:\\*\\*\\s*(.*)$`);
      const line = assessment.find((l) => fieldLine.test(l));
      if (!line) { // rule 14: presence
        violations.push(`INTENT.md: Assessment missing field '${field}'`);
        continue;
      }
      const rest = line.match(fieldLine)[1].trim();
      // Rule 14's enum check matches the VALUE TOKEN ONLY — trailing prose (blast-radius's
      // ` — <evidence>` clause) is not part of the match.
      const token = rest.split(/\s+/)[0] || '';
      if (!ASSESSMENT_ENUMS[field].includes(token)) {
        violations.push(`INTENT.md: Assessment field '${field}' has out-of-enum value '${token}'`);
      } else if (field === 'blast-radius') {
        // Rule 16: blast-radius carries its ` — <evidence>` clause for BOTH zero and wider.
        const evidence = rest.includes(BASIS_SEP) ? rest.split(BASIS_SEP).pop().trim() : '';
        if (evidence === '') {
          violations.push(`INTENT.md: Assessment blast-radius '${token}' missing its ' — <evidence>' clause`);
        }
      }
    }
  }
  } // end intentText !== null (rules 1-16 above are INTENT.md-content-dependent; the stage=plan
    // PLAN/SPEC-only checks below run regardless — the missing-file early return above is what
    // gates whether we even reach here with intentText === null)

  // Each sibling below is INDEPENDENTLY optional: one being absent must not skip another's checks.
  const dir = dirname(intentPath);

  // Rules 11-13: ASSUMPTIONS.md (optional — clean skip if absent). `linkedQids` feeds the spec Q-join.
  const assumptionLinkedQids = new Set();
  const assumptionsText = tryRead(join(dir, 'ASSUMPTIONS.md'));
    // intentText guard (A3): sibling rules are INTENT-companion checks — a no-INTENT stage=plan run
  // stays PLAN/SPEC-only (an ASSUMPTIONS/RESEARCH file without INTENT.md is not a lintable state).
  if (intentText !== null && assumptionsText !== null) {
    const irreversibleQs = new Set(questions.filter((q) => q.irreversible).map((q) => q.id));
    for (const line of assumptionsText.split(/\r?\n/)) {
      const idMatch = line.match(/\*\*A(\d+)\*\*/);
      if (!/^\s*-\s+\*\*A\d+\*\*/.test(line)) continue;
      const aid = `A${idMatch[1]}`;

      // Rule 11: the clause before the ` — ` basis separator states a rejected alternative (FIRST split).
      const before = line.split(BASIS_SEP)[0];
      if (!before.includes(', not ') && !before.includes(' vs ')) {
        violations.push(`ASSUMPTIONS.md: ${aid} states no rejected alternative (needs ", not " or " vs ")`);
      }

      // Rules 12 & 13: the `(Q<N>)` link. `(—)` has no Q — exempt from both.
      const link = line.match(/\(Q(\d+)\)/);
      if (link) {
        const qid = `Q${link[1]}`;
        assumptionLinkedQids.add(qid);
        if (!qids.has(qid)) {
          violations.push(`ASSUMPTIONS.md: ${aid} links unknown ${qid}`); // rule 12
        } else if (irreversibleQs.has(qid) && !/\[irreversible\]/.test(line)) {
          violations.push(`ASSUMPTIONS.md: ${aid} links irreversible ${qid} but is not marked [irreversible]`); // rule 13
        }
      }
    }
  }

  // RESEARCH.md entry-shape rules (presence-gated: RESEARCH exists → check; absent → clean skip).
  // `findingsQids` (Findings only) feeds the spec Q-join; `researchQids` (both sections) the research join.
  const findingsQids = new Set();
  const researchQids = new Set();
  const researchPath = join(dir, 'RESEARCH.md');
  const researchText = tryRead(researchPath);
  if (intentText !== null && researchText !== null) {
    const rlines = researchText.split(/\r?\n/);

    // Rule R1: the `# Research:` header must carry a concrete mode, not the placeholder.
    const header = rlines.find((l) => /^#\s+Research:/.test(l)) || '';
    let mode = null;
    if (/\(mode=greenfield\)/.test(header)) mode = 'greenfield';
    else if (/\(mode=brownfield\)/.test(header)) mode = 'brownfield';
    if (mode === null) {
      violations.push('RESEARCH.md: header missing a concrete (mode=greenfield) or (mode=brownfield)');
    }

    const findings = (section(rlines, '## Findings') || []).filter((l) => l.trim().startsWith('- '));
    const unanswered = (section(rlines, '## Unanswered') || []).filter((l) => l.trim().startsWith('- '));
    const qCount = new Map(); // Q-id → occurrences across Findings + Unanswered (rule R3)
    const countQ = (qid) => qCount.set(qid, (qCount.get(qid) || 0) + 1);

    for (const line of findings) {
      const qid = entryQid(line);
      if (!qid) { // rule R2
        violations.push('RESEARCH.md: Findings entry has no **Q<N>** (no unsolicited research)');
        continue;
      }
      if (!qids.has(qid)) violations.push(`RESEARCH.md: Findings entry cites ${qid} not in INTENT Questions`); // rule R2
      findingsQids.add(qid);
      researchQids.add(qid);
      countQ(qid);

      if (!/\[(high|med|low)\]/.test(line)) { // rule R4
        violations.push(`RESEARCH.md: ${qid} finding missing a confidence tag [high|med|low]`);
      }

      // Rules R5 & R6: source = segment after the LINE's LAST ` — ` (never split()[1]).
      if (!line.includes(BASIS_SEP)) {
        violations.push(`RESEARCH.md: ${qid} finding missing the ' — ' source separator`);
      } else {
        const source = line.split(BASIS_SEP).pop().trim();
        if (source === '') {
          violations.push(`RESEARCH.md: ${qid} finding has an empty source after the last ' — '`);
        } else {
          if (!(source.includes('http') || /\S+:\d+/.test(source))) { // rule R5
            violations.push(`RESEARCH.md: ${qid} finding source is not URL- or path:line-shaped`);
          }
          if (mode === 'greenfield' && !source.includes('http')) { // rule R6
            violations.push(`RESEARCH.md: ${qid} finding source must contain an http URL in greenfield mode`);
          }
        }
      }
    }

    for (const line of unanswered) {
      const qid = entryQid(line);
      if (!qid) { // rule R2
        violations.push('RESEARCH.md: Unanswered entry has no **Q<N>** (no unsolicited research)');
        continue;
      }
      if (!qids.has(qid)) violations.push(`RESEARCH.md: Unanswered entry cites ${qid} not in INTENT Questions`); // rule R2
      researchQids.add(qid);
      countQ(qid);
      if (!line.includes('risk:')) violations.push(`RESEARCH.md: ${qid} Unanswered entry missing risk:`); // rule R7
    }

    for (const [qid, count] of qCount) { // rule R3
      if (count > 1) violations.push(`RESEARCH.md: ${qid} is a duplicate — appears in more than one entry`);
    }
  }

  // Stage-gated joins (see header rationale) — each fires only for the stage that owns its file.
  if (stage === 'research') {
    if (researchText === null) {
      violations.push(`${researchPath}: missing file`);
    } else {
      // Rule R8: `## Evidence Against` heading must be present (presence only — no per-Q coverage;
      // that per-finding honesty is author-checked, not lintable — see RESEARCH.md's DoD).
      const rlines = researchText.split(/\r?\n/);
      if (section(rlines, '## Evidence Against') === null) {
        violations.push("RESEARCH.md: missing ## Evidence Against section (record 'none found' when empty)");
      }
      for (const q of questions) {
        if (q.route === 'research' && !researchQids.has(q.id)) {
          violations.push(`RESEARCH.md: route=research ${q.id} appears in neither Findings nor Unanswered`);
        }
      }
    }
  } else if (stage === 'spec') {
    const specPath = join(dir, 'SPEC.md');
    const specText = tryRead(specPath);
    if (specText === null) {
      violations.push(`${specPath}: missing file`);
    } else {
      // Rule S1: no duplicate AC-N within ## Acceptance criteria (section-scoped — a withdrawn
      // `(was AC-N)` note under ## Out of scope, or unbolded prose elsewhere, must not count).
      const acCounts = new Map();
      for (const acid of specAcIds(specText)) {
        acCounts.set(acid, (acCounts.get(acid) || 0) + 1);
      }
      for (const [acid, count] of acCounts) {
        if (count > 1) violations.push(`SPEC.md: ${acid} is duplicated in ## Acceptance criteria`);
      }

      // Terminal Q-join: resolved = INTENT Answers ∪ RESEARCH Findings (NOT Unanswered) ∪ ASSUMPTIONS links.
      const resolved = new Set([...answerQids, ...findingsQids, ...assumptionLinkedQids]);
      for (const q of questions) {
        if (!resolved.has(q.id) && !new RegExp(`${q.id}(?!\\d)`).test(specText)) {
          violations.push(`SPEC.md: ${q.id} is unresolved and its Q token appears nowhere in SPEC.md`);
        }
      }
    }
  } else if (stage === 'plan') {
    // Plan-exit trace matrix: PLAN's tasks must cover every SPEC AC, and cite no phantom AC. Both files
    // are required inputs of this gate — an absent one is a `missing file` violation (mirrors the owned-
    // file semantics of stage=research/spec; a clean skip would let a broken plan/spec look green).
    const planPath = join(dir, 'PLAN.md');
    const specPath = join(dir, 'SPEC.md');
    const planText = tryRead(planPath);
    const specText = tryRead(specPath);
    if (planText === null) violations.push(`${planPath}: missing file`);
    if (specText === null) violations.push(`${specPath}: missing file`);

    if (planText !== null) {
      const planLines = planText.split(/\r?\n/);

      // ---- T-id continuity — in-file checks P-T1/P-T2/P-T3/P-T8, ALWAYS run
      // within this stage=plan branch (unconditional on the snap below), and never outside it: doctor
      // calls lint() stage-less, so a leak here would BLOCK every auto resume (intentViolationsInAuto).
      const tidTasks = parseTasks(section(planLines, '## Tasks') || []);
      const tidLiveIds = new Set(tidTasks.map((t) => t.id));
      const tidRetiredIds = parseRetiredIds(planLines);
      const tidRetiredSet = new Set(tidRetiredIds);

      // P-T1: duplicate bolded T<N> among live tasks.
      const tidIdCounts = new Map();
      for (const t of tidTasks) tidIdCounts.set(t.id, (tidIdCounts.get(t.id) || 0) + 1);
      for (const [id, count] of tidIdCounts) {
        if (count > 1) violations.push(`PLAN.md: ${id} is duplicated among live tasks in ## Tasks`);
      }

      // P-T2: a live id also appears as (was T<N>) — retirement is terminal, no legal un-retire (a
      // purely within-file contradiction, so this check needs no snap).
      for (const id of tidRetiredSet) {
        if (tidLiveIds.has(id)) {
          violations.push(`PLAN.md: ${id} is retired and may not return — retirement is terminal; keep the ledger line and re-plan the work under a fresh id above the high-water mark`);
        }
      }

      // P-T3: every deps id resolves to a live bolded task.
      for (const t of tidTasks) {
        for (const depId of t.deps) {
          if (!tidLiveIds.has(depId)) {
            violations.push(`PLAN.md: ${t.id}'s deps=[] cites ${depId} which is not a live task — fix the dependency or drop it`);
          }
        }
      }

      // P-T8: typo-proof `## Retired tasks` heading + section-scoped machine-token ban (both halves of
      // the rule-15 idiom: at-most-one AND byte-exact — section() reads only the FIRST block, so a
      // duplicate heading would otherwise escape the ban scan below).
      const isRetiredHeading = (l) => /^## Retired/i.test(l.trim());
      const tidRetiredHeadings = planLines.filter(isRetiredHeading);
      if (tidRetiredHeadings.length > 1) {
        violations.push(`PLAN.md: ${tidRetiredHeadings.length} headings starting '## Retired' found — at most one allowed`);
      }
      for (const heading of tidRetiredHeadings) {
        if (heading.trim() !== '## Retired tasks') {
          violations.push(`PLAN.md: malformed Retired-tasks heading '${heading.trim()}' — must be exactly '## Retired tasks'`);
        }
      }
      // Every `(was T<N>)` line anywhere must sit inside the byte-exact `## Retired tasks` section.
      const tidRetiredIdx = planLines.findIndex((l) => l.trim() === '## Retired tasks');
      let tidRetiredEnd = planLines.length;
      if (tidRetiredIdx !== -1) {
        for (let i = tidRetiredIdx + 1; i < planLines.length; i++) {
          if (/^##\s/.test(planLines[i])) { tidRetiredEnd = i; break; }
        }
      }
      for (let i = 0; i < planLines.length; i++) {
        const m = planLines[i].match(/^\s*-\s+\(was T(\d+)\)/);
        if (!m) continue;
        const inSection = tidRetiredIdx !== -1 && i > tidRetiredIdx && i < tidRetiredEnd;
        if (!inSection) {
          violations.push(`PLAN.md: T${m[1]} retirement note found outside ## Retired tasks — move it inside the ledger section`);
        }
      }
      // EVERY line of the byte-exact `## Retired tasks` section (heading to next `## ` or EOF) — not
      // just `(was T<N>)` lines, else a wrapped entry's continuation line would smuggle a token past
      // the ban — carries none of the five banned tokens.
      const tidRetiredSection = section(planLines, '## Retired tasks');
      if (tidRetiredSection) {
        for (const line of tidRetiredSection) {
          for (const { test, desc } of RETIRED_BAN) {
            if (test(line)) {
              violations.push(`PLAN.md: ## Retired tasks line contains ${desc} — describe retirement in plain prose, not machine tokens`);
            }
          }
        }
      }

      // ---- Snap-diff checks (fail-open): `.devloop/state/<slug>.plan.snap` holds the last PLAN.md
      // that passed this same lint. Missing/unreadable/zero-task snap -> skip ALL of P-T0/P-T4/P-T4b/
      // P-T5/P-T6/P-T7 silently (nothing to diff against) — mirrors doctor-scan.mjs's fail-open style.
      // SNAP SEAT: prefer the caller-supplied `snapPath` (the snap's real, always-main-root location
      // under worktree mode); only derive it from the INTENT dir when no explicit path was given.
      const tidSnapPath = snapPath || join(dir, '..', '..', '.devloop', 'state', `${basename(dir)}.plan.snap`);
      const tidSnapText = tryRead(tidSnapPath);
      if (tidSnapText !== null) {
        const tidSnapLines = tidSnapText.split(/\r?\n/);
        const tidSnapTasks = parseTasks(section(tidSnapLines, '## Tasks') || []);
        if (tidSnapTasks.length > 0) {
          const oldLiveIds = new Set(tidSnapTasks.map((t) => t.id));
          const oldScopeById = new Map(tidSnapTasks.map((t) => [t.id, t.scope]));
          const oldRetiredSet = new Set(parseRetiredIds(tidSnapLines));
          const oldNums = [...oldLiveIds, ...oldRetiredSet].map((id) => Number(id.slice(1)));
          const maxOldNum = Math.max(...oldNums);

          if (tidTasks.length === 0) {
            // P-T0: aggregate zero-live guard — skips P-T4..P-T7 below.
            violations.push(`PLAN.md: all tasks dropped (0 live tasks) but the prior plan had ${tidSnapTasks.length} — restore surviving tasks or retire them under ## Retired tasks`);
          } else {
            // P-T4 / P-T4b: rebind (scope changed under the same id) + anchor removal (scope dropped
            // under the same id; the reverse — gaining a scope — is legal).
            for (const t of tidTasks) {
              if (!oldLiveIds.has(t.id)) continue;
              const oldScope = oldScopeById.get(t.id);
              if (oldScope !== null && t.scope !== null && oldScope !== t.scope) {
                violations.push(`PLAN.md: ${t.id} rebound: scope was \`${oldScope}\` in the prior plan, now \`${t.scope}\` — restore the scope or retire ${t.id} and mint a new id`);
              } else if (oldScope !== null && t.scope === null) {
                violations.push(`PLAN.md: ${t.id} lost its scope (was \`${oldScope}\`) — keep the token or retire ${t.id} and mint anew`);
              }
            }

            // P-T5: unretired drop — live in the prior plan, neither live nor retired now.
            for (const id of oldLiveIds) {
              if (!tidLiveIds.has(id) && !tidRetiredSet.has(id)) {
                const oldScope = oldScopeById.get(id);
                const scopeClause = oldScope !== null ? ` (scope \`${oldScope}\`)` : '';
                violations.push(`PLAN.md: ${id}${scopeClause} dropped without retirement — restore it, or retire it under ## Retired tasks and re-cover its ACs in another task or park them under ## Coverage gaps (retiring alone leaves the coverage rule firing, R5-N3)`);
              }
            }

            // P-T6: ledger erasure — the retired ledger is append-only; a prior entry may never vanish.
            for (const id of oldRetiredSet) {
              if (!tidRetiredSet.has(id)) {
                violations.push(`PLAN.md: retired entry (was ${id}) vanished from ## Retired tasks — the ledger is append-only; restore the line`);
              }
            }

            // P-T7: high-water mark — a genuinely new id (not live or retired in the prior plan) must
            // exceed the highest id ever used (live or retired).
            for (const t of tidTasks) {
              if (oldLiveIds.has(t.id) || oldRetiredSet.has(t.id)) continue;
              const num = Number(t.id.slice(1));
              if (num <= maxOldNum) {
                violations.push(`PLAN.md: new task ${t.id} is at/below the prior high-water mark T${maxOldNum} — number new tasks from T${maxOldNum + 1}`);
              }
            }
          }
        }
      }

      if (specText !== null) {
        const specAcs = new Set(specAcIds(specText));

        // Every `covers=[AC-1, AC-2]` id across all tasks (tolerant of interior whitespace).
        const covered = new Set();
        for (const line of planLines) {
          const m = line.match(/covers=\[([^\]]*)\]/);
          if (!m) continue;
          for (const raw of m[1].split(',')) {
            const id = raw.trim();
            if (/^AC-\d+$/.test(id)) covered.add(id);
          }
        }

        // ACs explicitly parked under ## Coverage gaps (an accepted, recorded non-mapping).
        const gaps = new Set();
        for (const line of section(planLines, '## Coverage gaps') || []) {
          for (const m of line.matchAll(/\bAC-(\d+)\b/g)) gaps.add(`AC-${m[1]}`);
        }

        // coverage: every SPEC AC appears in some task's covers=[] or is parked under ## Coverage gaps.
        for (const acid of specAcs) {
          if (!covered.has(acid) && !gaps.has(acid)) {
            violations.push(`PLAN.md: ${acid} is uncovered — in no task's covers=[] and not under ## Coverage gaps`);
          }
        }

        // dangling-covers: every covers=[] id exists as a bolded AC in SPEC ## Acceptance criteria.
        for (const acid of covered) {
          if (!specAcs.has(acid)) {
            violations.push(`PLAN.md: covers= cites ${acid} not in SPEC ## Acceptance criteria`);
          }
        }

        // D-join: every INTENT ## Decisions D-N must appear as a token in SPEC.md OR PLAN.md. Byte-loose
        // like the terminal Q-join (anywhere in either file counts; the semantic half lives in DoD prose).
        // `## Decisions` is optional — absent → no D-N to join → clean. No dup-D-N rule (dup-tolerant set).
        const decisionLines = (section(lines, '## Decisions') || []).filter((l) => /^\s*-\s+\*\*D\d+\*\*/.test(l));
        for (const line of decisionLines) {
          const did = `D${line.match(/\*\*D(\d+)\*\*/)[1]}`;
          const token = new RegExp(`${did}(?!\\d)`);
          if (!token.test(specText) && !token.test(planText)) {
            violations.push(`PLAN.md: ${did} decision appears as a token in neither SPEC.md nor PLAN.md`);
          }
        }
      }
    }
  }

  return violations;
}

const USAGE = 'usage: intent-lint.mjs <path-to-INTENT.md> [stage=research|stage=spec|stage=plan] [snap=<path-to-plan.snap>]';

function main() {
  const [intentPath, stageArg, snapArg] = process.argv.slice(2);
  if (!intentPath) {
    console.log(USAGE);
    process.exit(1);
  }
  let stage;
  if (stageArg !== undefined) {
    const m = stageArg.match(/^stage=(research|spec|plan)$/);
    if (!m) {
      console.log(USAGE);
      process.exit(1);
    }
    stage = m[1];
  }
  let snapPath;
  if (snapArg !== undefined) {
    const m = snapArg.match(/^snap=(.+)$/);
    if (!m) {
      console.log(USAGE);
      process.exit(1);
    }
    snapPath = m[1];
  }
  const violations = lint(intentPath, stage, snapPath);
  for (const v of violations) console.log(v);
  process.exit(violations.length === 0 ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
