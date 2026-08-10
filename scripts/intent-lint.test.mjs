#!/usr/bin/env node
// Dogfood for intent-lint.mjs — assert-based, no framework. Every case isolated in its own os.tmpdir()
// dir so it NEVER touches the real repo. The golden PASS pairs/trios are EXTRACTED from the skill-local
// artifact contracts (skills/discuss/references/{INTENT,ASSUMPTIONS}.md, skills/research/references/RESEARCH.md)
// at runtime (the worked INTENT/ASSUMPTIONS/RESEARCH examples), so if a contract drifts from the lint rules
// this test breaks — a living doc-code guard. FAIL fixtures are programmatic mutations of that golden,
// one per byte-checkable rule (the 13 INTENT/ASSUMPTIONS rules + the RESEARCH.md sibling rules + the
// stage-gated RESEARCH/SPEC Q-joins), each asserting exactly the expected violation surfaces.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lint } from './intent-lint.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'intent-lint.mjs');
const DISCUSS_REF = join(HERE, '..', 'skills', 'discuss', 'references');
const RESEARCH_REF = join(HERE, '..', 'skills', 'research', 'references');

let fails = 0;
function check(label, fn) {
  try {
    fn();
    console.log(`ok   : ${label}`);
  } catch (e) {
    console.log(`FAIL : ${label} — ${e.message}`);
    fails++;
  }
}

function mkwork() {
  return fs.mkdtempSync(join(tmpdir(), 'intentlint-'));
}

// Pull the first ```markdown fenced block from a skill-local artifact contract file (each contract
// file carries exactly one artifact schema — the worked example the lint rules are extracted from).
function firstBlock(path) {
  const lines = fs.readFileSync(path, 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === '```markdown');
  assert.notStrictEqual(start, -1, `no markdown fence in ${path}`);
  let end = -1;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].trim() === '```') { end = i; break; }
  }
  assert.notStrictEqual(end, -1, `unclosed fence in ${path}`);
  return lines.slice(start + 1, end).join('\n');
}

const GOLDEN_INTENT = firstBlock(join(DISCUSS_REF, 'INTENT.md'));
const GOLDEN_ASSUMPTIONS = firstBlock(join(DISCUSS_REF, 'ASSUMPTIONS.md'));
const GOLDEN_RESEARCH = firstBlock(join(RESEARCH_REF, 'RESEARCH.md'));

function writePair(dir, intent, assumptions) {
  fs.writeFileSync(join(dir, 'INTENT.md'), intent);
  if (assumptions !== null) fs.writeFileSync(join(dir, 'ASSUMPTIONS.md'), assumptions);
  return join(dir, 'INTENT.md');
}

// Run lint on a mutated golden and return the violations array.
function run(intent, assumptions) {
  const work = mkwork();
  try {
    const p = writePair(work, intent, assumptions);
    return lint(p);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// Run lint over an arbitrary sibling set. files = {intent, assumptions?, research?, spec?, plan?};
// null/absent keys are simply not written. Optional stage token is passed through to lint().
function runTrio(files, stage) {
  const work = mkwork();
  try {
    fs.writeFileSync(join(work, 'INTENT.md'), files.intent);
    if (files.assumptions != null) fs.writeFileSync(join(work, 'ASSUMPTIONS.md'), files.assumptions);
    if (files.research != null) fs.writeFileSync(join(work, 'RESEARCH.md'), files.research);
    if (files.spec != null) fs.writeFileSync(join(work, 'SPEC.md'), files.spec);
    if (files.plan != null) fs.writeFileSync(join(work, 'PLAN.md'), files.plan);
    return lint(join(work, 'INTENT.md'), stage);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// Minimal schema-valid INTENT (all Coverage rows Clear, no other rule fires) — for the spec-join arms
// that need a hand-built ledger rather than a mutated golden.
function minimalIntent(questions, answers) {
  return `# Intent: test feature

## Goal
A test feature for the resolution-source arms.

## Coverage
| category | status | note |
|----------|--------|------|
| goal | Clear | |
| scope | Clear | |
| success-criteria | Clear | |
| constraints | Clear | |
| integration-surface | Clear | |
| edge/failure | Clear | |

## Questions
${questions}

## Answers
${answers}
`;
}

function has(violations, needle) {
  return violations.some((v) => v.includes(needle));
}

// ---- Golden PASS (living doc-code guard) ----
check('golden: extracted INTENT+ASSUMPTIONS pair lints clean (incl. Q3/A1 [irreversible] propagation)', () => {
  // Sanity: the golden actually exercises propagation, else rule 13 is untested by the golden.
  assert.ok(/\*\*Q3\*\*[^\n]*\[irreversible\]/.test(GOLDEN_INTENT), 'golden Q3 must carry [irreversible]');
  assert.ok(/\*\*A1\*\*[^\n]*\(Q3\)[^\n]*\[irreversible\]/.test(GOLDEN_ASSUMPTIONS), 'golden A1 must link Q3 and carry [irreversible]');
  const v = run(GOLDEN_INTENT, GOLDEN_ASSUMPTIONS);
  assert.deepStrictEqual(v, [], `expected clean, got:\n${v.join('\n')}`);
});

// ---- 13 FAIL fixtures ----

// 1. `## Goal` section removed.
check('rule 1: ## Goal removed -> violation', () => {
  const intent = GOLDEN_INTENT.replace(/## Goal\n.*?\n\n/s, '');
  const v = run(intent, GOLDEN_ASSUMPTIONS);
  assert.ok(has(v, '## Goal'), `expected a ## Goal violation, got:\n${v.join('\n')}`);
});

// 2. `| edge/failure | ...` coverage row removed (5 of 6).
check('rule 2: edge/failure coverage row removed -> violation names it', () => {
  const intent = GOLDEN_INTENT.replace(/\| edge\/failure \|[^\n]*\n/, '');
  const v = run(intent, GOLDEN_ASSUMPTIONS);
  assert.ok(has(v, 'edge/failure'), `expected an edge/failure violation, got:\n${v.join('\n')}`);
});

// 3. scope row note `→ Q1` blanked (Partial with empty note).
check('rule 3: scope note blanked -> Partial/Missing empty-note violation', () => {
  const intent = GOLDEN_INTENT.replace('| scope | Partial | → Q1 |', '| scope | Partial |  |');
  const v = run(intent, GOLDEN_ASSUMPTIONS);
  assert.ok(has(v, 'scope'), `expected a scope note violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the scope violation, got:\n${v.join('\n')}`);
});

// 4. 7 extra well-formed questions appended (Q5-Q11) -> 11 total.
check('rule 4: 11 questions -> exceeds max 10 (only violation)', () => {
  const extra = Array.from({ length: 7 }, (_, i) => {
    const n = i + 5;
    return `- **Q${n}** [scope] route=user affects=SPEC split="opt-a${n} vs opt-b${n}": filler question ${n}?`;
  }).join('\n');
  const q4 = '- **Q4** [integration-surface] route=research affects=PLAN split="reuse report queue vs new worker": Is the report queue reusable?';
  const intent = GOLDEN_INTENT.replace(q4, `${q4}\n${extra}`);
  const v = run(intent, GOLDEN_ASSUMPTIONS);
  assert.ok(has(v, '11'), `expected an >10 questions violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the count violation, got:\n${v.join('\n')}`);
});

// 5-8. Four INDEPENDENT single-field drops on Q1 (never bundled).
check('rule 5: Q1 [scope] removed -> missing category', () => {
  const intent = GOLDEN_INTENT.replace('**Q1** [scope]', '**Q1**');
  const v = run(intent, GOLDEN_ASSUMPTIONS);
  assert.ok(has(v, 'Q1'), `expected Q1 category violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the Q1 category violation, got:\n${v.join('\n')}`);
});

check('rule 6: Q1 route=user removed -> missing route', () => {
  const intent = GOLDEN_INTENT.replace('**Q1** [scope] route=user ', '**Q1** [scope] ');
  const v = run(intent, GOLDEN_ASSUMPTIONS);
  assert.ok(has(v, 'route'), `expected Q1 route violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the Q1 route violation, got:\n${v.join('\n')}`);
});

check('rule 7: Q1 affects=SPEC removed -> missing affects', () => {
  const intent = GOLDEN_INTENT.replace('route=user affects=SPEC split=', 'route=user split=');
  const v = run(intent, GOLDEN_ASSUMPTIONS);
  assert.ok(has(v, 'affects'), `expected Q1 affects violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the Q1 affects violation, got:\n${v.join('\n')}`);
});

check('rule 8: Q1 split="..." removed -> missing split', () => {
  const intent = GOLDEN_INTENT.replace(' split="admins only vs all users"', '');
  const v = run(intent, GOLDEN_ASSUMPTIONS);
  assert.ok(has(v, 'split'), `expected Q1 split violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the Q1 split violation, got:\n${v.join('\n')}`);
});

// 9. Q2's split duplicated with Q1's value.
check('rule 9: duplicate split value -> violation', () => {
  const intent = GOLDEN_INTENT.replace('split="p95<200ms vs no target"', 'split="admins only vs all users"');
  const v = run(intent, GOLDEN_ASSUMPTIONS);
  assert.ok(has(v, 'duplicate'), `expected a duplicate-split violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the duplicate violation, got:\n${v.join('\n')}`);
});

// 10. Answers entry references a nonexistent Q-id.
check('rule 10: Answers references nonexistent Q9 -> violation', () => {
  const intent = GOLDEN_INTENT.replace('- **Q1**: all users', '- **Q9**: all users');
  const v = run(intent, GOLDEN_ASSUMPTIONS);
  assert.ok(has(v, 'Q9'), `expected an unknown-Q answer violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the Answers violation, got:\n${v.join('\n')}`);
});

// 11. A2 loses its rejected alternative.
check('rule 11: A2 rejected-alternative removed -> violation', () => {
  const assumptions = GOLDEN_ASSUMPTIONS.replace('assume CSV output, not XLSX', 'assume CSV output');
  const v = run(GOLDEN_INTENT, assumptions);
  assert.ok(has(v, 'A2'), `expected an A2 rejected-alternative violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the A2 violation, got:\n${v.join('\n')}`);
});

// 12. A1's (Q3) link dangles.
check('rule 12: A1 (Q3)->(Q9) dangling link -> violation', () => {
  const assumptions = GOLDEN_ASSUMPTIONS.replace('**A1** (Q3)', '**A1** (Q9)');
  const v = run(GOLDEN_INTENT, assumptions);
  assert.ok(has(v, 'Q9'), `expected a dangling-link violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the dangling-link violation, got:\n${v.join('\n')}`);
});

// 13. A1 drops [irreversible] while Q3 still carries it.
check('rule 13: A1 [irreversible] dropped while Q3 carries it -> propagation violation', () => {
  const assumptions = GOLDEN_ASSUMPTIONS.replace('affects=SPEC [irreversible]', 'affects=SPEC');
  const v = run(GOLDEN_INTENT, assumptions);
  assert.ok(has(v, 'irreversible'), `expected a propagation violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the propagation violation, got:\n${v.join('\n')}`);
});

// ---- Empty-state edges ----

// (a) missing INTENT.md -> exit 1 AND `missing file` message (NOT a clean 0). Verify the REAL exit code
//     via spawnSync; also spawn the golden dir (exit 0) and a violation fixture (exit 1).
check('edge a: missing INTENT.md -> exit 1 + "missing file"', () => {
  const work = mkwork();
  try {
    const p = join(work, 'INTENT.md'); // never written
    const r = spawnSync('node', [SCRIPT, p], { encoding: 'utf8' });
    assert.strictEqual(r.status, 1, `expected exit 1, got ${r.status}`);
    assert.ok(r.stdout.includes('missing file'), `expected "missing file", got:\n${r.stdout}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

check('edge a: golden dir -> exit 0; violation fixture -> exit 1 (real process)', () => {
  const good = mkwork();
  const bad = mkwork();
  try {
    const gp = writePair(good, GOLDEN_INTENT, GOLDEN_ASSUMPTIONS);
    const rgood = spawnSync('node', [SCRIPT, gp], { encoding: 'utf8' });
    assert.strictEqual(rgood.status, 0, `expected clean exit 0, got ${rgood.status}\n${rgood.stdout}`);

    const bp = writePair(bad, GOLDEN_INTENT.replace(/## Goal\n.*?\n\n/s, ''), GOLDEN_ASSUMPTIONS);
    const rbad = spawnSync('node', [SCRIPT, bp], { encoding: 'utf8' });
    assert.strictEqual(rbad.status, 1, `expected violation exit 1, got ${rbad.status}\n${rbad.stdout}`);
  } finally {
    fs.rmSync(good, { recursive: true, force: true });
    fs.rmSync(bad, { recursive: true, force: true });
  }
});

// (b) missing ASSUMPTIONS.md alongside valid golden INTENT -> clean skip of the ASSUMPTIONS checks.
check('edge b: missing ASSUMPTIONS.md + valid INTENT -> clean', () => {
  const v = run(GOLDEN_INTENT, null);
  assert.deepStrictEqual(v, [], `expected clean skip, got:\n${v.join('\n')}`);
});

// ============================================================================
// ## Assessment (bug-lane C5): presence+enum, at-most-one, blast-radius evidence
// ============================================================================

const ASSESSMENT_FIELDS = ['verdict', 'severity', 'confidence', 'blast-radius', 'route'];

// A minimal, coverage-clear bug INTENT with NO ## Questions/## Answers (a bug always writes INTENT,
// but may have no open questions — G6b) plus the given ## Assessment body.
// `heading` lets the prefix-shaped-heading fixtures (G7b/G7c) swap in a suffixed `## Assessment (…)`.
function bugIntent(assessmentBody, heading = '## Assessment') {
  return `# Intent: fix null pointer crash

## Goal
Fix the crash when a user submits an empty form.

## Coverage
| category | status | note |
|----------|--------|------|
| goal | Clear | |
| scope | Clear | |
| success-criteria | Clear | |
| constraints | Clear | |
| integration-surface | Clear | |
| edge/failure | Clear | |

${heading}
${assessmentBody}
`;
}

// Builds the five `- **field:** value` lines. `overrides[field] = null` omits that field's line
// entirely (G6c); any other override string replaces its value (G6/G6d/G6e).
function assessmentLines(overrides = {}) {
  const base = {
    verdict: 'valid',
    severity: 'high',
    confidence: 'high',
    'blast-radius': 'zero — no callers outside skills/discuss/',
    route: 'pipeline',
  };
  const merged = { ...base, ...overrides };
  return ASSESSMENT_FIELDS.filter((f) => merged[f] !== null).map((f) => `- **${f}:** ${merged[f]}`).join('\n');
}

// G6f: a well-formed Assessment (all five fields, blast-radius: zero — <evidence>, no ## Questions)
// must PASS. Doubles as G6b (no ## Questions is legal on a bug INTENT).
check('assessment G6f: well-formed Assessment (no ## Questions) -> clean (PASS)', () => {
  const v = run(bugIntent(assessmentLines()), null);
  assert.deepStrictEqual(v, [], `expected clean, got:\n${v.join('\n')}`);
});

// G6 / G6c: one bad-enum + one omitted-field fixture per field (5 each).
for (const field of ASSESSMENT_FIELDS) {
  check(`assessment G6: '${field}' bad enum value -> violation`, () => {
    const v = run(bugIntent(assessmentLines({ [field]: 'bogus' })), null);
    assert.ok(has(v, field) && has(v, 'out-of-enum'), `expected an out-of-enum violation for ${field}, got:\n${v.join('\n')}`);
  });

  check(`assessment G6c: '${field}' field omitted -> violation`, () => {
    const v = run(bugIntent(assessmentLines({ [field]: null })), null);
    assert.ok(has(v, field) && has(v, 'missing field'), `expected a missing-field violation for ${field}, got:\n${v.join('\n')}`);
  });
}

// G6d: blast-radius `wider` with no ` — <evidence>` clause -> violation.
check('assessment G6d: blast-radius "wider" with no evidence -> violation', () => {
  const v = run(bugIntent(assessmentLines({ 'blast-radius': 'wider' })), null);
  assert.ok(has(v, 'blast-radius') && has(v, 'clause'), `expected a blast-radius evidence violation, got:\n${v.join('\n')}`);
});

// G6e: blast-radius `zero` with no ` — <evidence>` clause -> violation. Distinct from G6c (which
// removes the whole line): the field is present and in-enum, only the evidence clause is missing.
check('assessment G6e: blast-radius "zero" with no evidence -> violation', () => {
  const v = run(bugIntent(assessmentLines({ 'blast-radius': 'zero' })), null);
  assert.ok(has(v, 'blast-radius') && has(v, 'clause'), `expected a blast-radius evidence violation, got:\n${v.join('\n')}`);
});

// G7: two ## Assessment sections -> at-most-one violation (enforces C2's replace semantics).
check('assessment G7: two ## Assessment sections -> at-most-one violation', () => {
  const intent = bugIntent(assessmentLines()) + `\n## Assessment\n${assessmentLines()}\n`;
  const v = run(intent, null);
  assert.strictEqual(v.length, 1, `expected exactly one violation, got:\n${v.join('\n')}`);
  assert.ok(has(v, '## Assessment sections'), `expected an at-most-one violation, got:\n${v.join('\n')}`);
});

// G7b: a stale exact `## Assessment` plus a SUFFIXED current one (`## Assessment (re-assessed)`).
// Exact-match-only heading detection let this evade rule 15 entirely (count stayed 1) while drive's
// `sed -n '/^## Assessment/,/^## /p'` range ENDED at the suffixed heading — so the stale `valid`
// block was linted and the current `invalid` verdict was read by nobody. Must not lint clean.
check('assessment G7b: exact stale + suffixed current heading -> violations (no silent bypass)', () => {
  const intent = bugIntent(assessmentLines())
    + `\n## Assessment (re-assessed)\n${assessmentLines({ verdict: 'invalid' })}\n`;
  const v = run(intent, null);
  assert.ok(v.length > 0, 'expected violations, got a clean pass (the proven bypass)');
  assert.ok(has(v, '## Assessment sections'), `expected the at-most-one violation, got:\n${v.join('\n')}`);
  assert.ok(has(v, 'malformed Assessment heading'), `expected a malformed-heading violation, got:\n${v.join('\n')}`);
});

// G7c: a LONE suffixed heading skipped all three Assessment rules — a bug INTENT with no verdict at
// all passed exit 0. Now the heading is a violation AND the block under it is still field-linted.
check('assessment G7c: lone suffixed heading w/ bad + missing fields -> violations, not clean', () => {
  const v = run(bugIntent(assessmentLines({ verdict: 'bogus', route: null }), '## Assessment (round 2)'), null);
  assert.ok(has(v, 'malformed Assessment heading'), `expected a malformed-heading violation, got:\n${v.join('\n')}`);
  assert.ok(has(v, 'out-of-enum'), `expected the fields under it to still be linted, got:\n${v.join('\n')}`);
  assert.ok(has(v, "missing field 'route'"), `expected the missing-field rule to still fire, got:\n${v.join('\n')}`);
});

// G7d: `## Assessments` (no word boundary) is a DIFFERENT section — not an Assessment heading, so a
// non-bug INTENT carrying one stays clean (pins the prefix match to a word boundary, not startsWith).
check('assessment G7d: "## Assessments" is not an Assessment heading -> clean', () => {
  const v = run(GOLDEN_INTENT + '\n## Assessments\n\nsome unrelated prose\n', GOLDEN_ASSUMPTIONS);
  assert.deepStrictEqual(v, [], `expected clean, got:\n${v.join('\n')}`);
});

// G8: non-bug INTENT (no ## Assessment section at all) -> zero new violations, and the pre-existing
// golden pair (which carries no ## Assessment) still lints clean — "byte-identical to today".
check('assessment G8: INTENT with no ## Assessment -> zero new violations', () => {
  assert.ok(!GOLDEN_INTENT.includes('## Assessment'), 'golden INTENT must not carry ## Assessment');
  const v = run(GOLDEN_INTENT, GOLDEN_ASSUMPTIONS);
  assert.deepStrictEqual(v, [], `expected clean (no Assessment section), got:\n${v.join('\n')}`);
});

// ============================================================================
// RESEARCH.md sibling rules + stage-gated Q-joins
// ============================================================================

// ---- Golden RESEARCH trio PASS (living doc-code guard) ----
check('golden: RESEARCH trio lints clean with no stage AND with stage=research', () => {
  // Precondition: the golden INTENT's route=research questions are exactly Q2 and Q4 — the two the
  // golden RESEARCH block satisfies (Q2 in Findings, Q4 in Unanswered). Mirrors the [irreversible]
  // precondition the INTENT golden asserts.
  const researchRoutes = [...GOLDEN_INTENT.matchAll(/\*\*(Q\d+)\*\*[^\n]*route=research/g)].map((m) => m[1]).sort();
  assert.deepStrictEqual(researchRoutes, ['Q2', 'Q4'], 'golden INTENT route=research Qs must be Q2,Q4');
  assert.ok(/## Findings\n- \*\*Q2\*\*/.test(GOLDEN_RESEARCH), 'golden RESEARCH must answer Q2 in Findings');
  assert.ok(/## Unanswered\n- \*\*Q4\*\*/.test(GOLDEN_RESEARCH), 'golden RESEARCH must carry Q4 in Unanswered');

  const files = { intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research: GOLDEN_RESEARCH };
  assert.deepStrictEqual(runTrio(files), [], 'expected clean (no stage)');
  assert.deepStrictEqual(runTrio(files, 'research'), [], 'expected clean (stage=research)');
});

// ---- Presence-gated RESEARCH FAIL fixtures (one per new rule) ----

// r1. header carries the placeholder rather than a concrete mode.
check('research r1: header mode placeholder -> mode violation', () => {
  const research = GOLDEN_RESEARCH.replace('(mode=brownfield)', '(mode=greenfield|brownfield)');
  const v = runTrio({ intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research });
  assert.ok(has(v, 'mode'), `expected a mode violation, got:\n${v.join('\n')}`);
});

// r2a. a Findings entry with no **Q<N>** -> "no unsolicited research".
check('research r2a: finding without **Q<N>** -> no-unsolicited-research violation', () => {
  const research = GOLDEN_RESEARCH.replace('- **Q2** [high]:', '- [high]:');
  const v = runTrio({ intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research });
  assert.ok(has(v, 'no unsolicited research'), `expected a no-unsolicited-research violation, got:\n${v.join('\n')}`);
});

// r2b. a Findings entry citing a Q not in INTENT's Questions.
check('research r2b: finding cites unknown Q9 -> violation', () => {
  const research = GOLDEN_RESEARCH.replace('- **Q2** [high]:', '- **Q9** [high]:');
  const v = runTrio({ intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research });
  assert.ok(has(v, 'Q9'), `expected an unknown-Q9 violation, got:\n${v.join('\n')}`);
});

// r3. Q2 appears in both Findings and Unanswered.
check('research r3: Q2 in Findings AND Unanswered -> duplicate violation', () => {
  const research = GOLDEN_RESEARCH.replace(
    '- **Q4**: queue internals undocumented',
    '- **Q2**: also unresolved → risk: double answer; flag.\n- **Q4**: queue internals undocumented',
  );
  const v = runTrio({ intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research });
  assert.ok(has(v, 'duplicate') && has(v, 'Q2'), `expected a Q2 duplicate violation, got:\n${v.join('\n')}`);
});

// r4. Q2 finding drops its confidence tag.
check('research r4: finding missing confidence tag -> violation', () => {
  const research = GOLDEN_RESEARCH.replace('- **Q2** [high]:', '- **Q2**:');
  const v = runTrio({ intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research });
  assert.ok(has(v, 'confidence'), `expected a confidence violation, got:\n${v.join('\n')}`);
});

// r5a. trailing ` — ` with nothing after -> empty source.
check('research r5a: empty source after last em-dash -> violation', () => {
  const research = GOLDEN_RESEARCH.replace(' — docs/slo.md:12', ' — ');
  const v = runTrio({ intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research });
  assert.ok(has(v, 'source'), `expected an empty-source violation, got:\n${v.join('\n')}`);
});

// r5b. no ` — ` separator at all.
check('research r5b: finding missing the em-dash separator -> violation', () => {
  const research = GOLDEN_RESEARCH.replace(' — docs/slo.md:12', ' docs/slo.md:12');
  const v = runTrio({ intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research });
  assert.ok(has(v, 'separator'), `expected a separator violation, got:\n${v.join('\n')}`);
});

// r5c. last segment is prose (neither http nor path:line).
check('research r5c: source is prose, not URL/path:line -> shape violation', () => {
  const research = GOLDEN_RESEARCH.replace('docs/slo.md:12', 'the platform norm');
  const v = runTrio({ intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research });
  assert.ok(has(v, 'source'), `expected a source-shape violation, got:\n${v.join('\n')}`);
});

// r6. greenfield mode requires an http source; a path:line source violates it.
check('research r6: greenfield source without http -> greenfield-URL violation', () => {
  const research = GOLDEN_RESEARCH.replace('(mode=brownfield)', '(mode=greenfield)');
  const v = runTrio({ intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research });
  assert.ok(has(v, 'greenfield'), `expected a greenfield-URL violation, got:\n${v.join('\n')}`);
});

// r7. Unanswered entry without risk:.
check('research r7: Unanswered entry missing risk: -> violation', () => {
  const research = GOLDEN_RESEARCH.replace('→ risk: PLAN may double-build a worker', '→ PLAN may double-build a worker');
  const v = runTrio({ intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research });
  assert.ok(has(v, 'risk'), `expected a missing-risk violation, got:\n${v.join('\n')}`);
});

// Separator-robustness PASS guard — kills a split()[1] implementation (its middle segment is prose and
// would fail source-shape); the true SOURCE is the segment after the LAST ` — `.
check('research: interior em-dashes with URL last segment -> clean (kills split()[1])', () => {
  const research = GOLDEN_RESEARCH
    .replace('(mode=brownfield)', '(mode=greenfield)')
    .replace(
      '- **Q2** [high]: p95<200ms is the platform norm; adopt it. — docs/slo.md:12',
      '- **Q2** [high]: latency target — p95 under 200ms — is the norm; adopt it. — https://example.com/slo',
    );
  const v = runTrio({ intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research });
  assert.deepStrictEqual(v, [], `expected clean, got:\n${v.join('\n')}`);
});

// Independent-optional refactor: INTENT + RESEARCH, NO ASSUMPTIONS -> RESEARCH rules still run.
check('research: INTENT+RESEARCH without ASSUMPTIONS still runs RESEARCH rules', () => {
  const research = GOLDEN_RESEARCH.replace('(mode=brownfield)', '(mode=greenfield|brownfield)');
  const v = runTrio({ intent: GOLDEN_INTENT, research });
  assert.ok(has(v, 'mode'), `expected a mode violation with no ASSUMPTIONS present, got:\n${v.join('\n')}`);
});

// ---- Stage-gated joins ----

// stage=research join: a route=research Q in neither section. No-stage must NOT wedge (discuss re-runs
// the self-check on files it doesn't own); stage=research fires the named join.
check('stage=research: route=research Q absent from RESEARCH -> no-stage passes, stage names Q4', () => {
  const research = GOLDEN_RESEARCH.replace(/\n- \*\*Q4\*\*:[^\n]*/, '');
  const files = { intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research };
  assert.deepStrictEqual(runTrio(files), [], 'no-stage must pass (must not wedge discuss)');
  const v = runTrio(files, 'research');
  assert.ok(has(v, 'Q4'), `expected a Q4 join violation at stage=research, got:\n${v.join('\n')}`);
});

// stage=research Evidence Against presence (rule R8): golden already carries the heading -> clean.
check('stage=research: ## Evidence Against present -> clean', () => {
  const files = { intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research: GOLDEN_RESEARCH };
  const v = runTrio(files, 'research');
  assert.deepStrictEqual(v, [], `expected clean, got:\n${v.join('\n')}`);
});

// stage=research Evidence Against presence: heading removed -> violation naming it; no-stage untouched.
check('stage=research: ## Evidence Against removed -> violation; no-stage untouched', () => {
  const research = GOLDEN_RESEARCH.replace(/## Evidence Against\n.*?\n\n/s, '');
  const files = { intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research };
  assert.deepStrictEqual(runTrio(files), [], 'no-stage must not wedge on the Evidence Against rule');
  const v = runTrio(files, 'research');
  assert.ok(has(v, 'Evidence Against'), `expected an Evidence Against violation, got:\n${v.join('\n')}`);
});

// stage=spec terminal Q-join: golden resolves Q1 (Answers) ∪ Q2 (Finding) ∪ Q3 (ASSUMPTIONS link); Q4 is
// unresolved (only in RESEARCH Unanswered), so it must appear as a `Q4` token in SPEC.md.
check('stage=spec: unresolved Q4 absent from SPEC -> FAILS; SPEC citing Q4 -> passes', () => {
  const base = { intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research: GOLDEN_RESEARCH };
  const specNoQ4 = '# Spec: export\n\n## Goal\nExport feature.\n';
  const vFail = runTrio({ ...base, spec: specNoQ4 }, 'spec');
  assert.ok(has(vFail, 'Q4'), `expected a Q4 spec-join violation, got:\n${vFail.join('\n')}`);

  const specWithQ4 = '# Spec: export\n\n## Open questions\n- [NEEDS CLARIFICATION: queue reusability (Q4)]\n';
  const vPass = runTrio({ ...base, spec: specWithQ4 }, 'spec');
  assert.deepStrictEqual(vPass, [], `expected clean when SPEC cites Q4, got:\n${vPass.join('\n')}`);
});

// stage=spec resolution-source arms — each passes with SPEC NOT citing the Q, because the Q is resolved
// through a distinct channel (Answers / RESEARCH Finding / ASSUMPTIONS link).
check('stage=spec arm A: Q resolved only via INTENT Answers -> clean (SPEC need not cite it)', () => {
  const intent = minimalIntent(
    '- **Q1** [scope] route=user affects=SPEC split="admins only vs all users": Who can trigger?',
    '- **Q1**: all users.',
  );
  const spec = '# Spec: t\n\n## Goal\nA feature.\n';
  assert.deepStrictEqual(runTrio({ intent, spec }, 'spec'), []);
});

check('stage=spec arm B: Q resolved only via a RESEARCH Finding -> clean', () => {
  const intent = minimalIntent(
    '- **Q1** [scope] route=research affects=SPEC split="admins only vs all users": Who can trigger?',
    '',
  );
  const research = '# Research: t  (mode=brownfield)\n\n## Findings\n- **Q1** [high]: all users. — docs/x.md:1\n\n## Unanswered\n';
  const spec = '# Spec: t\n\n## Goal\nA feature.\n';
  assert.deepStrictEqual(runTrio({ intent, research, spec }, 'spec'), []);
});

check('stage=spec arm C: Q resolved only via an ASSUMPTIONS (Q<N>) link -> clean', () => {
  const intent = minimalIntent(
    '- **Q1** [scope] route=user affects=SPEC split="admins only vs all users": Who can trigger?',
    '',
  );
  const assumptions = '# Assumptions: t\n\n- **A1** (Q1): assume all users, not admins only — platform default. affects=SPEC\n';
  const spec = '# Spec: t\n\n## Goal\nA feature.\n';
  assert.deepStrictEqual(runTrio({ intent, assumptions, spec }, 'spec'), []);
});

// stage=spec Q-id boundary guard: unresolved Q1 must NOT be satisfied by SPEC text that only contains
// Q10 (substring match would wrongly treat "Q10" as citing "Q1").
check('stage=spec: unresolved Q1 not satisfied by SPEC citing only Q10 -> flags exactly Q1', () => {
  const intent = minimalIntent(
    [
      '- **Q1** [scope] route=user affects=SPEC split="admins only vs all users": Who can trigger?',
      '- **Q10** [scope] route=user affects=SPEC split="sync vs async": How does it run?',
    ].join('\n'),
    '- **Q10**: async.',
  );
  const spec = '# Spec: t\n\n## Open questions\n- [NEEDS CLARIFICATION: run mode (Q10)]\n';
  const v = runTrio({ intent, spec }, 'spec');
  assert.deepStrictEqual(v, ['SPEC.md: Q1 is unresolved and its Q token appears nowhere in SPEC.md'], `got:\n${v.join('\n')}`);
});

// ---- stage=spec: duplicate-AC-N rule (decision 6) ----

// dup-AC 1: two **AC-2** bullets in ## Acceptance criteria -> stage=spec exit1 with exactly the
// dup violation; the SAME bytes -> bare AND stage=research exit 0 (neither owns SPEC — wedge guard).
// A valid RESEARCH.md is included so the stage=research exit-0 arm tests the join, not the
// missing-RESEARCH-file rule.
check('stage=spec dup-AC: two **AC-2** bullets -> exactly the dup violation; bare/research untouched', () => {
  const specDup = '# Spec: export\n\n## Acceptance criteria\n'
    + '- **AC-1** [truth]: WHEN x THE SYSTEM SHALL y\n'
    + '- **AC-2** [artifact]: THE SYSTEM SHALL z\n'
    + '- **AC-2** [truth]: THE SYSTEM SHALL w\n\n'
    + '## Open questions\n- [NEEDS CLARIFICATION: queue reusability (Q4)]\n';
  const files = { intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research: GOLDEN_RESEARCH, spec: specDup };

  const vSpec = runTrio(files, 'spec');
  assert.deepStrictEqual(vSpec, ['SPEC.md: AC-2 is duplicated in ## Acceptance criteria'], `expected exactly the dup violation, got:\n${vSpec.join('\n')}`);

  assert.deepStrictEqual(runTrio(files), [], 'expected bare invocation to stay clean (SPEC is not its file)');
  assert.deepStrictEqual(runTrio(files, 'research'), [], 'expected stage=research to stay clean (SPEC is not its file)');
});

// dup-AC 2: withdrawal form — `(was AC-2)` under ## Out of scope must not count as a live AC-2,
// and must not collide with an absent AC-2 in ## Acceptance criteria.
check('stage=spec dup-AC: withdrawn (was AC-2) note under Out of scope -> clean', () => {
  const spec = '# Spec: export\n\n## Acceptance criteria\n'
    + '- **AC-1** [truth]: WHEN x THE SYSTEM SHALL y\n\n'
    + '## Out of scope\n- (was AC-2) superseded — no longer needed after the re-gate\n\n'
    + '## Open questions\n- [NEEDS CLARIFICATION: queue reusability (Q4)]\n';
  const files = { intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research: GOLDEN_RESEARCH, spec };
  assert.deepStrictEqual(runTrio(files, 'spec'), [], `expected clean, got:\n${runTrio(files, 'spec').join('\n')}`);
});

// dup-AC 3: section-scope guard — a prose mention of AC-1 in ## Open questions must not double-count
// against the single **AC-1** bullet in ## Acceptance criteria (kills a whole-file or unbolded scan).
check('stage=spec dup-AC: prose "AC-1" mention in Open questions -> not counted, clean', () => {
  const intent = minimalIntent(
    '- **Q1** [scope] route=user affects=SPEC split="admins only vs all users": Who can trigger?',
    '- **Q1**: all users.',
  );
  const spec = '# Spec: t\n\n## Acceptance criteria\n- **AC-1** [manual]: threshold TBD (Q1)\n\n'
    + '## Open questions\n- [NEEDS CLARIFICATION: AC-1 threshold unknown (Q1)]\n';
  const v = runTrio({ intent, spec }, 'spec');
  assert.deepStrictEqual(v, [], `expected clean, got:\n${v.join('\n')}`);
});

// dup-AC 4: unique-ACs clean control.
check('stage=spec dup-AC: AC-1..AC-3 all unique -> clean', () => {
  const spec = '# Spec: export\n\n## Acceptance criteria\n'
    + '- **AC-1** [truth]: WHEN x THE SYSTEM SHALL y\n'
    + '- **AC-2** [artifact]: THE SYSTEM SHALL z\n'
    + '- **AC-3** [truth]: IF c THEN THE SYSTEM SHALL w\n\n'
    + '## Open questions\n- [NEEDS CLARIFICATION: queue reusability (Q4)]\n';
  const files = { intent: GOLDEN_INTENT, assumptions: GOLDEN_ASSUMPTIONS, research: GOLDEN_RESEARCH, spec };
  const v = runTrio(files, 'spec');
  assert.deepStrictEqual(v, [], `expected clean, got:\n${v.join('\n')}`);
});

// ============================================================================
// stage=plan: AC→task coverage trace matrix (framework-steal decision 2)
// ============================================================================

// An empty-Questions INTENT that lints clean on its own — the plan-stage arms care only about
// SPEC↔PLAN, so the INTENT contributes zero base violations.
const PLAN_INTENT = minimalIntent('', '');
const PLAN_SPEC = '# Spec: export\n\n## Acceptance criteria\n'
  + '- **AC-1** [truth]: WHEN x THE SYSTEM SHALL y\n'
  + '- **AC-2** [artifact]: THE SYSTEM SHALL z\n'
  + '- **AC-3** [truth]: IF c THEN THE SYSTEM SHALL w\n';

function planFixture(plan, spec = PLAN_SPEC) {
  return runTrio({ intent: PLAN_INTENT, spec, plan }, 'plan');
}

// pass: every SPEC AC lands in some task's covers=[] (parse tolerant of interior whitespace).
check('stage=plan: all ACs covered by covers=[] -> clean', () => {
  const plan = '# Plan: export\n\n## Tasks\n'
    + '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1, AC-2]: build core\n'
    + '- **T2** [standard] scope=`b` deps=[] covers=[AC-3]: wire config\n\n'
    + '## Coverage gaps\nnone\n';
  assert.deepStrictEqual(planFixture(plan), [], `expected clean, got:\n${planFixture(plan).join('\n')}`);
});

// coverage: an AC in no covers= and no Coverage gaps -> violation. SAME bytes bare (no stage) must NOT
// fire the plan join (wedge guard — mirrors the dup-AC bare/research guard).
check('stage=plan coverage: AC-3 uncovered -> violation; bare invocation untouched', () => {
  const plan = '# Plan: export\n\n## Tasks\n'
    + '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1,AC-2]: build core\n';
  const files = { intent: PLAN_INTENT, spec: PLAN_SPEC, plan };
  const v = runTrio(files, 'plan');
  assert.ok(has(v, 'AC-3 is uncovered'), `expected an AC-3 coverage violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the AC-3 violation, got:\n${v.join('\n')}`);
  assert.deepStrictEqual(runTrio(files), [], 'bare invocation must not fire the plan join');
});

// coverage: an uncovered AC explicitly parked under ## Coverage gaps -> clean (recorded non-mapping).
check('stage=plan coverage: AC-3 parked under ## Coverage gaps -> clean', () => {
  const plan = '# Plan: export\n\n## Tasks\n'
    + '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1,AC-2]: build core\n\n'
    + '## Coverage gaps\n- AC-3: needs a human UX judgment; no automatable task\n';
  assert.deepStrictEqual(planFixture(plan), [], `expected clean, got:\n${planFixture(plan).join('\n')}`);
});

// dangling-covers: a covers= id with no matching bolded SPEC AC -> violation (corrupt trace matrix).
check('stage=plan dangling-covers: covers=[AC-9] with no such SPEC AC -> violation', () => {
  const plan = '# Plan: export\n\n## Tasks\n'
    + '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1,AC-2]: build core\n'
    + '- **T2** [standard] scope=`b` deps=[] covers=[AC-3,AC-9]: wire config\n';
  const v = planFixture(plan);
  assert.ok(has(v, 'covers= cites AC-9'), `expected an AC-9 dangling-covers violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the AC-9 violation, got:\n${v.join('\n')}`);
});

// A withdrawn `(was AC-3)` note under ## Out of scope is not a live AC: coverage does not require it,
// and citing it in covers= is a dangling reference (it is not a bolded **AC-3** in Acceptance criteria).
const WITHDRAWN_SPEC = '# Spec: export\n\n## Acceptance criteria\n'
  + '- **AC-1** [truth]: WHEN x THE SYSTEM SHALL y\n'
  + '- **AC-2** [artifact]: THE SYSTEM SHALL z\n\n'
  + '## Out of scope\n- (was AC-3) dropped after the re-gate\n';

check('stage=plan: withdrawn (was AC-3) not required in covers= -> clean', () => {
  const plan = '# Plan: export\n\n## Tasks\n'
    + '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1,AC-2]: build core\n';
  assert.deepStrictEqual(planFixture(plan, WITHDRAWN_SPEC), [], `expected clean, got:\n${planFixture(plan, WITHDRAWN_SPEC).join('\n')}`);
});

check('stage=plan: covers= citing withdrawn (was AC-3) -> dangling violation', () => {
  const plan = '# Plan: export\n\n## Tasks\n'
    + '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1,AC-2,AC-3]: build core\n';
  const v = planFixture(plan, WITHDRAWN_SPEC);
  assert.ok(has(v, 'covers= cites AC-3'), `expected an AC-3 dangling-covers violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the AC-3 dangling violation, got:\n${v.join('\n')}`);
});

// An indented `e.g.` sub-line under an AC (spec-by-example rider) is not itself an AC — it must not
// inflate the required-coverage set (kills a scan that treats any AC-section line as a criterion).
check('stage=plan: indented e.g. sub-line under an AC is not a criterion -> clean', () => {
  const spec = '# Spec: export\n\n## Acceptance criteria\n'
    + '- **AC-1** [truth]: WHEN x THE SYSTEM SHALL y\n'
    + '  - e.g. WHEN the input is empty THE SYSTEM SHALL return []\n'
    + '- **AC-2** [artifact]: THE SYSTEM SHALL z\n';
  const plan = '# Plan: export\n\n## Tasks\n'
    + '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1,AC-2]: build core\n';
  assert.deepStrictEqual(planFixture(plan, spec), [], `expected clean, got:\n${planFixture(plan, spec).join('\n')}`);
});

// stage=plan required inputs: PLAN present but SPEC absent -> SPEC missing-file violation (a clean skip
// would let a plan with no contract look green).
check('stage=plan: PLAN present but SPEC missing -> SPEC missing-file violation', () => {
  const plan = '# Plan: export\n\n## Tasks\n- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n';
  const v = runTrio({ intent: PLAN_INTENT, plan }, 'plan');
  assert.ok(v.some((x) => x.includes('SPEC.md') && x.includes('missing file')), `expected a SPEC missing-file violation, got:\n${v.join('\n')}`);
});

// ============================================================================
// stage=plan: INTENT ## Decisions D-join (framework-steal decision 3)
// ============================================================================

// A fully-covering plan for PLAN_SPEC (all 3 ACs land in a task's covers=[]), so the plan arms below
// isolate the D-join — no coverage/dangling noise. INTENT gains a ## Decisions section with D1.
const COVER_PLAN = '# Plan: export\n\n## Tasks\n'
  + '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1, AC-2]: build core\n'
  + '- **T2** [standard] scope=`b` deps=[] covers=[AC-3]: wire config\n';
const DECISION_INTENT = PLAN_INTENT + '\n## Decisions\n'
  + '- **D1**: exports run as an async job, not inline — reuse the report queue.\n';

// D-join joined in SPEC: D1 token anywhere in SPEC.md counts.
check('stage=plan D-join: D1 reflected in SPEC -> clean', () => {
  const spec = PLAN_SPEC + '\n## Design notes\n- exports run async (D1)\n';
  assert.deepStrictEqual(runTrio({ intent: DECISION_INTENT, spec, plan: COVER_PLAN }, 'plan'), []);
});

// D-join joined only in PLAN: a decision may legitimately surface at plan altitude only.
check('stage=plan D-join: D1 reflected only in PLAN -> clean', () => {
  const plan = '# Plan: export\n\n## Tasks\n'
    + '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1, AC-2]: build core\n'
    + '- **T2** [standard] scope=`b` deps=[] covers=[AC-3]: wire the async job (D1)\n';
  assert.deepStrictEqual(runTrio({ intent: DECISION_INTENT, spec: PLAN_SPEC, plan }, 'plan'), []);
});

// D-join unjoined: D1 in neither SPEC nor PLAN -> exactly the D-join violation (bare must not fire it).
check('stage=plan D-join: D1 in neither SPEC nor PLAN -> violation; bare untouched', () => {
  const files = { intent: DECISION_INTENT, spec: PLAN_SPEC, plan: COVER_PLAN };
  const v = runTrio(files, 'plan');
  assert.ok(has(v, 'D1'), `expected a D1 join violation, got:\n${v.join('\n')}`);
  assert.strictEqual(v.length, 1, `expected only the D1 violation, got:\n${v.join('\n')}`);
  assert.deepStrictEqual(runTrio(files), [], 'bare invocation must not fire the D-join');
});

// No ## Decisions section: the section is optional -> clean (PLAN_INTENT carries no Decisions).
check('stage=plan D-join: no ## Decisions section -> clean', () => {
  assert.deepStrictEqual(runTrio({ intent: PLAN_INTENT, spec: PLAN_SPEC, plan: COVER_PLAN }, 'plan'), []);
});

// D-id boundary guard: unjoined D1 must NOT be satisfied by a D10 token (substring match would wrongly
// treat "D10" as citing "D1"), mirroring the Q10/Q1 spec-join guard.
check('stage=plan D-join: D1 not satisfied by a D10 token -> flags exactly D1', () => {
  const plan = '# Plan: export\n\n## Tasks\n'
    + '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1, AC-2]: build core\n'
    + '- **T2** [standard] scope=`b` deps=[] covers=[AC-3]: wire config (D10)\n';
  const v = runTrio({ intent: DECISION_INTENT, spec: PLAN_SPEC, plan }, 'plan');
  assert.deepStrictEqual(v, ['PLAN.md: D1 decision appears as a token in neither SPEC.md nor PLAN.md'], `got:\n${v.join('\n')}`);
});

// No dup-D-N rule (dup-tolerant set): two **D1** entries, both joined -> clean, no duplicate violation.
check('stage=plan D-join: duplicate D1 entries both joined -> clean (no dup-D rule)', () => {
  const intent = PLAN_INTENT + '\n## Decisions\n'
    + '- **D1**: run async, not inline — reuse the report queue.\n'
    + '- **D1**: run async, not inline — restated after a re-gate.\n';
  const spec = PLAN_SPEC + '\n## Design notes\n- exports run async (D1)\n';
  assert.deepStrictEqual(runTrio({ intent, spec, plan: COVER_PLAN }, 'plan'), []);
});

// ============================================================================
// stage=plan: T-id continuity — in-file (P-T1/P-T2/P-T3/P-T8) checks always
// run; snap-diff (P-T0/P-T4/P-T4b/P-T5/P-T6/P-T7) checks are fail-open against
// `.devloop/state/<slug>.plan.snap`. The snap path formula (`join(dir, '..', '..', '.devloop',
// 'state', basename(dir) + '.plan.snap')`) escapes ABOVE a flat mkwork() dir, so these cases build a
// NESTED `<tmp>/specs/<slug>/` + `<tmp>/.devloop/state/` layout, everything inside one mkdtemp root.
// ============================================================================

const TID_SLUG = 'feature';
const TID_SPEC = '# Spec: feature\n\n## Acceptance criteria\n- **AC-1** [truth]: WHEN x THE SYSTEM SHALL y\n';

// `extra` (e.g. a `## Retired tasks` block) is spliced between `## Tasks` and `## Complexity
// tracking`. AC-1 is always parked under `## Coverage gaps` too, so none of these fixtures ever
// trip the (unrelated) coverage rule regardless of whether a task's own covers=[] also cites it.
function tidPlan(tasksBlock, extra = '') {
  return `# Plan: feature\n\n## Tasks\n${tasksBlock}\n${extra}## Complexity tracking\n<none>\n\n`
    + '## Coverage gaps\n- AC-1: not the focus of this fixture\n';
}

// Builds <tmp>/specs/<slug>/{INTENT,SPEC,PLAN}.md + <tmp>/.devloop/state/, optionally seeding
// `<slug>.plan.snap`, runs lint(stage=plan), and cleans up. `snap: null` (default) = no snap file.
function tidRun({ plan, spec = TID_SPEC, snap = null }) {
  const root = mkwork();
  try {
    const specDir = join(root, 'specs', TID_SLUG);
    const stateDir = join(root, '.devloop', 'state');
    fs.mkdirSync(specDir, { recursive: true });
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(join(specDir, 'INTENT.md'), PLAN_INTENT);
    fs.writeFileSync(join(specDir, 'SPEC.md'), spec);
    fs.writeFileSync(join(specDir, 'PLAN.md'), plan);
    if (snap !== null) fs.writeFileSync(join(stateDir, `${TID_SLUG}.plan.snap`), snap);
    return lint(join(specDir, 'INTENT.md'), 'plan');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// Same layout, but the snap PATH is a directory, not a file — simulates an unreadable snap
// (readFileSync throws EISDIR) without relying on platform-specific chmod semantics.
function tidRunUnreadableSnap({ plan, spec = TID_SPEC }) {
  const root = mkwork();
  try {
    const specDir = join(root, 'specs', TID_SLUG);
    const stateDir = join(root, '.devloop', 'state');
    fs.mkdirSync(specDir, { recursive: true });
    fs.mkdirSync(join(stateDir, `${TID_SLUG}.plan.snap`), { recursive: true });
    fs.writeFileSync(join(specDir, 'INTENT.md'), PLAN_INTENT);
    fs.writeFileSync(join(specDir, 'SPEC.md'), spec);
    fs.writeFileSync(join(specDir, 'PLAN.md'), plan);
    return lint(join(specDir, 'INTENT.md'), 'plan');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// ---- Snap fail-open ----

check('T-id: no snap file -> snap-diff checks skipped silently', () => {
  const plan = tidPlan('- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: build core\n');
  const v = tidRun({ plan });
  assert.deepStrictEqual(v, [], `expected clean (nothing to diff against), got:\n${v.join('\n')}`);
});

check('T-id: unreadable snap (path is a dir) -> skipped silently, same as missing', () => {
  const plan = tidPlan('- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: build core\n');
  const v = tidRunUnreadableSnap({ plan });
  assert.deepStrictEqual(v, [], `expected clean (unreadable snap treated as absent), got:\n${v.join('\n')}`);
});

// ---- Snap-diff: P-T0 zero-live guard ----

check('T-id P-T0: new plan drops ALL tasks vs a non-empty snap -> one aggregate violation', () => {
  const snap = tidPlan('- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: build core\n');
  const plan = '# Plan: feature\n\n## Tasks\n\n## Complexity tracking\n<none>\n\n## Coverage gaps\n- AC-1: dropped\n';
  const v = tidRun({ plan, snap });
  assert.strictEqual(v.length, 1, `expected exactly one aggregate violation, got:\n${v.join('\n')}`);
  assert.ok(has(v, '0 live tasks') && has(v, 'the prior plan had 1'), `expected the P-T0 message, got:\n${v.join('\n')}`);
});

// ---- Snap-diff: P-T4 rebind / P-T4b anchor removal ----

check('T-id P-T4: same id, scope rebound vs the snap -> rebind violation carrying prior + new scope', () => {
  const snap = tidPlan('- **T1** [tdd] scope=`email_sender` deps=[] covers=[AC-1]: old task\n');
  const plan = tidPlan('- **T1** [tdd] scope=`verify_recipient` deps=[] covers=[AC-1]: new task\n');
  const v = tidRun({ plan, snap });
  assert.deepStrictEqual(v, [
    'PLAN.md: T1 rebound: scope was `email_sender` in the prior plan, now `verify_recipient` — restore the scope or retire T1 and mint a new id',
  ], `got:\n${v.join('\n')}`);
});

check('T-id P-T4b: same id loses its scope vs the snap -> anchor-removal violation', () => {
  const snap = tidPlan('- **T1** [tdd] scope=`config` deps=[] covers=[AC-1]: old task\n');
  const plan = tidPlan('- **T1** [standard] deps=[] covers=[AC-1]: new task, no scope\n');
  const v = tidRun({ plan, snap });
  assert.deepStrictEqual(v, [
    'PLAN.md: T1 lost its scope (was `config`) — keep the token or retire T1 and mint anew',
  ], `got:\n${v.join('\n')}`);
});

check('T-id P-T4b reverse: same id GAINS a scope it did not have before -> allowed, clean', () => {
  const snap = tidPlan('- **T1** [standard] deps=[] covers=[AC-1]: old task, no scope\n');
  const plan = tidPlan('- **T1** [standard] scope=`x` deps=[] covers=[AC-1]: new task\n');
  const v = tidRun({ plan, snap });
  assert.deepStrictEqual(v, [], `expected clean (gaining a scope is legal), got:\n${v.join('\n')}`);
});

// ---- Snap-diff: P-T5 unretired drop / legit retirement PASS ----

check('T-id P-T5: T1 present in snap, absent (neither live nor retired) in new plan -> violation', () => {
  const snap = tidPlan(
    '- **T1** [tdd] scope=`run_due` deps=[] covers=[AC-1]: old task\n'
    + '- **T2** [tdd] scope=`b` deps=[] covers=[]: kept\n',
  );
  const plan = tidPlan('- **T2** [tdd] scope=`b` deps=[] covers=[AC-1]: kept\n');
  const v = tidRun({ plan, snap });
  assert.deepStrictEqual(v, [
    'PLAN.md: T1 (scope `run_due`) dropped without retirement — restore it, or retire it under ## Retired tasks and re-cover its ACs in another task or park them under ## Coverage gaps (retiring alone leaves the coverage rule firing, R5-N3)',
  ], `got:\n${v.join('\n')}`);
});

check('T-id: T1 dropped AND properly retired (matching the snap) -> clean, legit retirement', () => {
  const snap = tidPlan(
    '- **T1** [tdd] scope=`run_due` deps=[] covers=[AC-1]: old task\n'
    + '- **T2** [tdd] scope=`b` deps=[] covers=[]: kept\n',
  );
  const plan = tidPlan(
    '- **T2** [tdd] scope=`b` deps=[] covers=[AC-1]: kept\n',
    '## Retired tasks\n- (was T1) run_due: superseded by re-plan — merged into T2\n\n',
  );
  const v = tidRun({ plan, snap });
  assert.deepStrictEqual(v, [], `expected clean, got:\n${v.join('\n')}`);
});

// ---- Snap-diff: P-T6 ledger erasure ----

check('T-id P-T6: a retired ledger entry present in the snap vanishes from the new retired section -> violation', () => {
  const snap = tidPlan(
    '- **T2** [tdd] scope=`b` deps=[] covers=[AC-1]: kept\n',
    '## Retired tasks\n- (was T1) run_due: superseded by re-plan — merged into T2\n\n',
  );
  const plan = tidPlan('- **T2** [tdd] scope=`b` deps=[] covers=[AC-1]: kept\n'); // ledger dropped
  const v = tidRun({ plan, snap });
  assert.deepStrictEqual(v, [
    'PLAN.md: retired entry (was T1) vanished from ## Retired tasks — the ledger is append-only; restore the line',
  ], `got:\n${v.join('\n')}`);
});

// ---- Snap-diff: P-T7 high-water mark ----

check('T-id P-T7: a new task id at/below the prior high-water mark -> violation naming the next free id', () => {
  const snap = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: kept\n'
    + '- **T9** [tdd] scope=`b` deps=[] covers=[]: kept too\n',
  );
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: kept\n'
    + '- **T9** [tdd] scope=`b` deps=[] covers=[]: kept too\n'
    + '- **T5** [standard] deps=[] covers=[]: newly minted, but below the mark\n',
  );
  const v = tidRun({ plan, snap });
  assert.deepStrictEqual(v, [
    'PLAN.md: new task T5 is at/below the prior high-water mark T9 — number new tasks from T10',
  ], `got:\n${v.join('\n')}`);
});

check('T-id P-T7: a new id above the prior high-water mark, incl. one that only exists retired -> clean', () => {
  const snap = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: kept\n',
    '## Retired tasks\n- (was T9) old: superseded\n\n',
  );
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: kept\n'
    + '- **T10** [standard] deps=[] covers=[]: newly minted, above the retired T9 too\n',
    '## Retired tasks\n- (was T9) old: superseded\n\n',
  );
  const v = tidRun({ plan, snap });
  assert.deepStrictEqual(v, [], `expected clean, got:\n${v.join('\n')}`);
});

// ---- In-file: P-T1 duplicate live id / P-T2 live-id-in-retired / P-T3 dangling dep ----

check('T-id P-T1: duplicate bolded T-id among live tasks -> violation', () => {
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: first\n'
    + '- **T1** [standard] deps=[] covers=[]: duplicate id\n',
  );
  const v = tidRun({ plan });
  assert.ok(has(v, 'T1 is duplicated among live tasks'), `expected a duplicate-id violation, got:\n${v.join('\n')}`);
});

check('T-id P-T2: an id is both live AND retired in the same file -> retirement-is-terminal violation', () => {
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: revived\n',
    '## Retired tasks\n- (was T1) old: superseded\n\n',
  );
  const v = tidRun({ plan });
  assert.ok(has(v, 'T1 is retired and may not return'), `expected a P-T2 violation, got:\n${v.join('\n')}`);
});

check('T-id P-T3: deps=[] cites a non-live id -> dangling-dependency violation', () => {
  const plan = tidPlan('- **T1** [tdd] scope=`a` deps=[T9] covers=[AC-1]: x\n');
  const v = tidRun({ plan });
  assert.ok(has(v, "T1's deps=[] cites T9"), `expected a dangling-dep violation, got:\n${v.join('\n')}`);
});

check('T-id: empty deps=[] must not fire P-T3 (empty element filtered, not a dangling dep)', () => {
  const plan = tidPlan('- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n');
  const v = tidRun({ plan });
  assert.deepStrictEqual(v, [], `expected clean, got:\n${v.join('\n')}`);
});

check('T-id: deps=[ T1 , T2 ] with interior whitespace parses cleanly (no false dangling dep)', () => {
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n'
    + '- **T2** [standard] deps=[] covers=[]: y\n'
    + '- **T3** [standard] deps=[ T1 , T2 ] covers=[]: z\n',
  );
  const v = tidRun({ plan });
  assert.deepStrictEqual(v, [], `expected clean, got:\n${v.join('\n')}`);
});

// ---- In-file: P-T8 typo-proof heading + section-scoped token ban ----

check('T-id P-T8(i): "## Retired Tasks" (case/word drift) -> malformed-heading violation', () => {
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n',
    '## Retired Tasks\n- (was T2) old: superseded\n\n',
  );
  const v = tidRun({ plan });
  assert.ok(has(v, "malformed Retired-tasks heading '## Retired Tasks'"), `expected a malformed-heading violation, got:\n${v.join('\n')}`);
});

check('T-id P-T8(i): two "## Retired tasks" headings -> at-most-one violation', () => {
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n',
    '## Retired tasks\n- (was T2) old: superseded\n\n## Retired tasks\n- (was T3) old2: superseded\n\n',
  );
  const v = tidRun({ plan });
  assert.ok(has(v, '2 headings'), `expected an at-most-one violation, got:\n${v.join('\n')}`);
});

check('T-id P-T8(ii): a (was T<N>) line outside ## Retired tasks -> violation, no paste-ready fragment', () => {
  const plan = '# Plan: feature\n\n## Tasks\n- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n\n'
    + '## Complexity tracking\n<none>\n\n- (was T2) stray note outside the ledger\n\n'
    + '## Coverage gaps\n- AC-1: parked\n';
  const v = tidRun({ plan });
  assert.ok(has(v, 'T2 retirement note found outside ## Retired tasks'), `expected an outside-section violation, got:\n${v.join('\n')}`);
  assert.ok(!v.some((m) => m.includes('(was T2)')), 'message must not carry a paste-ready (was T<N>) fragment');
});

check('T-id P-T8(iii): retired-section line with a backticked scope=` token -> banned, described not quoted', () => {
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n',
    '## Retired tasks\n- (was T2) old task, formerly scope=`run_due`\n\n',
  );
  const v = tidRun({ plan });
  assert.ok(has(v, 'a backticked scope token'), `expected a backticked-scope-token violation, got:\n${v.join('\n')}`);
  assert.ok(!v.some((m) => m.includes('scope=`')), 'message must describe, never quote, the banned token');
});

check('T-id P-T8(iii): retired-section line with covers=[ -> banned-token violation', () => {
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n',
    '## Retired tasks\n- (was T2) old task, covers=[AC-9] restated\n\n',
  );
  const v = tidRun({ plan });
  assert.ok(has(v, 'a covers=[ ] list'), `expected a covers=[ violation, got:\n${v.join('\n')}`);
});

check('T-id P-T8(iii): retired-section line with deps=[ -> banned-token violation', () => {
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n',
    '## Retired tasks\n- (was T2) old task, deps=[T1] restated\n\n',
  );
  const v = tidRun({ plan });
  assert.ok(has(v, 'a deps=[ ] list'), `expected a deps=[ violation, got:\n${v.join('\n')}`);
});

check('T-id P-T8(iii): retired-section line with a bolded **T<N>** -> banned-token violation', () => {
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n',
    '## Retired tasks\n- (was T2) merged into **T1**\n\n',
  );
  const v = tidRun({ plan });
  assert.ok(has(v, 'a bolded T-id'), `expected a bolded-T-id violation, got:\n${v.join('\n')}`);
});

check('T-id P-T8(iii): retired-section line with a D<N> token -> banned-token violation', () => {
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n',
    '## Retired tasks\n- (was T2) superseded per D3\n\n',
  );
  const v = tidRun({ plan });
  assert.ok(has(v, 'a D-id token'), `expected a D-id-token violation, got:\n${v.join('\n')}`);
});

check('T-id P-T8(iii): boundary-less D-match — "SCHED3" also trips the ban (mirrors the whole-text D-join matcher)', () => {
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n',
    '## Retired tasks\n- (was T2) superseded by SCHED3 replanning\n\n',
  );
  const v = tidRun({ plan });
  assert.ok(has(v, 'a D-id token'), `expected the boundary-less D-match to fire on SCHED3, got:\n${v.join('\n')}`);
});

// ---- Contract-template regression: the fixed fence lints clean verbatim ----

// Extracted from PLAN.md's own artifact-contract fence (living doc-code guard, mirrors the golden
// INTENT/RESEARCH pattern above): if the fence's `## Retired tasks` heading ever regresses off
// byte-exact, or the `(was T4)` example line moves/mutates, P-T8(i) would flag any real PLAN copied
// verbatim from the doc, and this catches it here instead of in a consumer project.
const PLAN_TEMPLATE = firstBlock(join(HERE, '..', 'skills', 'plan', 'references', 'PLAN.md'));
const PLAN_TEMPLATE_SPEC = '# Spec: t\n\n## Acceptance criteria\n'
  + '- **AC-1** [truth]: token verification\n'
  + '- **AC-2** [truth]: token verification detail\n'
  + '- **AC-3** [truth]: config loader\n'
  + '- **AC-4** [truth]: wire /login\n';

check('T-id: PLAN.md contract fence copied verbatim (bare ## Retired tasks + (was T4) example) lints CLEAN at stage=plan', () => {
  assert.ok(/^## Retired tasks$/m.test(PLAN_TEMPLATE), 'fence heading must be byte-exact "## Retired tasks"');
  assert.ok(PLAN_TEMPLATE.includes('- (was T4) email_sender:'), 'fence must still carry the (was T4) example line');
  const v = tidRun({ plan: PLAN_TEMPLATE, spec: PLAN_TEMPLATE_SPEC });
  assert.deepStrictEqual(v, [], `expected clean (in-file checks; no snap needed), got:\n${v.join('\n')}`);
});

// ---- Multi-line task parse ----

check('T-id: a multi-line (wrapped) task bullet parses fields from its first line only', () => {
  const plan = tidPlan(
    '- **T1** [tdd] scope=`create_schedule` deps=[] covers=[AC-1]: a long description that\n'
    + '  wraps onto a continuation line with no further scope=/deps=/covers= tokens of its own\n'
    + '- **T2** [standard] deps=[T1] covers=[]: second task\n',
  );
  const v = tidRun({ plan });
  assert.deepStrictEqual(v, [], `expected clean (T2's dep on T1 resolves; continuation line ignored), got:\n${v.join('\n')}`);
});

// ---- Interior-whitespace scope non-rebind ----

check('T-id: extra interior whitespace around fields does not create a false rebind vs the snap', () => {
  const snap = tidPlan('- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: old\n');
  const plan = tidPlan('- **T1**  [tdd]   scope=`a`   deps=[]  covers=[AC-1]: new, reformatted\n');
  const v = tidRun({ plan, snap });
  assert.deepStrictEqual(v, [], `expected clean (same scope token despite surrounding whitespace drift), got:\n${v.join('\n')}`);
});

// ---- Self-repairing messages carry prior-plan values (P-T4/P-T5/P-T7 together) ----

check('T-id: self-repairing messages carry prior-plan values (P-T4 scope-was, P-T5 scope, P-T7 next-id)', () => {
  const snap = tidPlan(
    '- **T1** [tdd] scope=`email_sender` deps=[] covers=[AC-1]: old\n'
    + '- **T4** [tdd] scope=`run_due` deps=[] covers=[]: old\n'
    + '- **T9** [tdd] scope=`z` deps=[] covers=[]: old\n',
  );
  const plan = tidPlan(
    '- **T1** [tdd] scope=`verify_recipient` deps=[] covers=[AC-1]: new\n'
    + '- **T9** [tdd] scope=`z` deps=[] covers=[]: kept\n'
    + '- **T5** [standard] deps=[] covers=[]: newly minted, below the mark\n',
  );
  const v = tidRun({ plan, snap });
  assert.ok(v.some((m) => m.includes('scope was `email_sender`') && m.includes('now `verify_recipient`')), `expected P-T4 to carry both prior and new scopes, got:\n${v.join('\n')}`);
  assert.ok(v.some((m) => m.includes('T4 (scope `run_due`) dropped')), `expected P-T5 to name the dropped scope, got:\n${v.join('\n')}`);
  assert.ok(v.some((m) => m.includes('T5 is at/below the prior high-water mark T9') && m.includes('number new tasks from T10')), `expected P-T7 to carry the high-water mark and next-free id, got:\n${v.join('\n')}`);
});

// ---- CLI / exit-code edges (real process via spawnSync) ----
check('cli: stage=research w/o RESEARCH -> exit1+missing; stage=spec w/o SPEC -> exit1+missing; stage=bogus -> exit1 usage; INTENT-only no stage -> exit0', () => {
  const work = mkwork();
  try {
    const p = writePair(work, GOLDEN_INTENT, null); // INTENT only, no siblings

    const rResearch = spawnSync('node', [SCRIPT, p, 'stage=research'], { encoding: 'utf8' });
    assert.strictEqual(rResearch.status, 1, `stage=research: expected exit 1, got ${rResearch.status}`);
    assert.ok(rResearch.stdout.includes('missing file'), `stage=research: expected "missing file", got:\n${rResearch.stdout}`);

    const rSpec = spawnSync('node', [SCRIPT, p, 'stage=spec'], { encoding: 'utf8' });
    assert.strictEqual(rSpec.status, 1, `stage=spec: expected exit 1, got ${rSpec.status}`);
    assert.ok(rSpec.stdout.includes('missing file'), `stage=spec: expected "missing file", got:\n${rSpec.stdout}`);

    const rPlan = spawnSync('node', [SCRIPT, p, 'stage=plan'], { encoding: 'utf8' });
    assert.strictEqual(rPlan.status, 1, `stage=plan: expected exit 1, got ${rPlan.status}`);
    assert.ok(rPlan.stdout.includes('PLAN.md') && rPlan.stdout.includes('SPEC.md') && rPlan.stdout.includes('missing file'),
      `stage=plan: expected PLAN+SPEC missing-file lines, got:\n${rPlan.stdout}`);

    const rBogus = spawnSync('node', [SCRIPT, p, 'stage=bogus'], { encoding: 'utf8' });
    assert.strictEqual(rBogus.status, 1, `stage=bogus: expected exit 1, got ${rBogus.status}`);
    assert.ok(rBogus.stdout.includes('usage'), `stage=bogus: expected usage, got:\n${rBogus.stdout}`);

    const rPlain = spawnSync('node', [SCRIPT, p], { encoding: 'utf8' });
    assert.strictEqual(rPlain.status, 0, `INTENT-only no-stage: expected exit 0, got ${rPlain.status}\n${rPlain.stdout}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ============================================================================
// stage=plan with INTENT.md ABSENT (A3 — widen the plan gate to no-INTENT features)
// ============================================================================

// Same nested <tmp>/specs/<slug>/ + <tmp>/.devloop/state/ layout as tidRun, but INTENT.md is never
// written — the no-INTENT, all-Clear feature this widening covers.
function tidRunNoIntent({ plan, spec = TID_SPEC, snap = null }) {
  const root = mkwork();
  try {
    const specDir = join(root, 'specs', TID_SLUG);
    const stateDir = join(root, '.devloop', 'state');
    fs.mkdirSync(specDir, { recursive: true });
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(join(specDir, 'SPEC.md'), spec);
    fs.writeFileSync(join(specDir, 'PLAN.md'), plan);
    if (snap !== null) fs.writeFileSync(join(stateDir, `${TID_SLUG}.plan.snap`), snap);
    return lint(join(specDir, 'INTENT.md'), 'plan'); // INTENT.md never written
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

check('A3 no-INTENT: stage=plan runs the PLAN/SPEC checks (T-id, coverage) with INTENT.md absent -> clean when covered', () => {
  const plan = tidPlan('- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: build core\n');
  const v = tidRunNoIntent({ plan });
  assert.deepStrictEqual(v, [], `expected clean (checks run, D-join has nothing to join), got:\n${v.join('\n')}`);
});

check('A3 no-INTENT: stage=plan coverage rule still fires (AC-1 uncovered) with INTENT.md absent', () => {
  const plan = '# Plan: feature\n\n## Tasks\n- **T1** [tdd] scope=`a` deps=[] covers=[]: x\n\n'
    + '## Complexity tracking\n<none>\n\n## Coverage gaps\n<none>\n';
  const v = tidRunNoIntent({ plan });
  assert.ok(has(v, 'AC-1 is uncovered'), `expected the coverage rule to fire with no INTENT, got:\n${v.join('\n')}`);
});

// Sibling gate (post-review fix): a no-INTENT stage=plan run stays PLAN/SPEC-only even when a
// sibling ASSUMPTIONS.md exists whose content would violate rule 11 under a normal INTENT run —
// sibling rules are INTENT-companion checks and must not fire without INTENT.md.
check('A3 no-INTENT: violating ASSUMPTIONS.md sibling emits nothing (PLAN/SPEC-only)', () => {
  const root = mkwork();
  try {
    const specDir = join(root, 'specs', TID_SLUG);
    fs.mkdirSync(specDir, { recursive: true });
    fs.mkdirSync(join(root, '.devloop', 'state'), { recursive: true });
    fs.writeFileSync(join(specDir, 'SPEC.md'), TID_SPEC);
    fs.writeFileSync(join(specDir, 'PLAN.md'),
      tidPlan('- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: build core\n'));
    fs.writeFileSync(join(specDir, 'ASSUMPTIONS.md'), '- **A1** just a bare claim — some basis\n');
    const v = lint(join(specDir, 'INTENT.md'), 'plan');
    assert.deepStrictEqual(v, [],
      `expected clean (sibling rules gated on INTENT presence), got:\n${v.join('\n')}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Guard test (plan doc, "Guard tests" section): a build that wires the missing-INTENT bypass but
// never loads the snap-diff checks passes everything else green and fails only this row.
check('A3 guard: no-INTENT + existing snap + hand-rebound scope= -> exit 1 with the P-T4 message', () => {
  const snap = tidPlan('- **T1** [tdd] scope=`email_sender` deps=[] covers=[AC-1]: old task\n');
  const plan = tidPlan('- **T1** [tdd] scope=`verify_recipient` deps=[] covers=[AC-1]: new task\n');
  const v = tidRunNoIntent({ plan, snap });
  assert.deepStrictEqual(v, [
    'PLAN.md: T1 rebound: scope was `email_sender` in the prior plan, now `verify_recipient` — restore the scope or retire T1 and mint a new id',
  ], `got:\n${v.join('\n')}`);
});

// Guard test: the bare/stage-less call must NOT inherit the stage=plan bypass (belt-and-braces pin —
// every live call site already guards on INTENT existence, so this pins the contract, not a
// reachable regression). Contrasted against stage=plan on the SAME missing-INTENT fixture, which
// must pass clean.
check('A3 guard (CLI): missing-INTENT fixture -> bare call exit1 "missing file"; stage=plan exit0 clean', () => {
  const work = mkwork();
  try {
    const specDir = join(work, 'specs', TID_SLUG);
    fs.mkdirSync(specDir, { recursive: true });
    fs.writeFileSync(join(specDir, 'SPEC.md'), TID_SPEC);
    fs.writeFileSync(join(specDir, 'PLAN.md'), tidPlan('- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: x\n'));
    const p = join(specDir, 'INTENT.md'); // never written

    const rBare = spawnSync('node', [SCRIPT, p], { encoding: 'utf8' });
    assert.strictEqual(rBare.status, 1, `bare: expected exit 1, got ${rBare.status}`);
    assert.ok(rBare.stdout.includes('missing file'), `bare: expected "missing file", got:\n${rBare.stdout}`);

    const rPlan = spawnSync('node', [SCRIPT, p, 'stage=plan'], { encoding: 'utf8' });
    assert.strictEqual(rPlan.status, 0, `stage=plan: expected exit 0 (no-INTENT all-Clear), got ${rPlan.status}\n${rPlan.stdout}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// stage=research and stage=spec must stay byte-unchanged: missing INTENT.md itself (not just a
// missing RESEARCH/SPEC sibling) is still a fail-closed exit1 "missing file" for both.
check('A3: stage=research and stage=spec still exit1 "missing file" when INTENT.md itself is absent (unchanged)', () => {
  const work = mkwork();
  try {
    const p = join(work, 'INTENT.md'); // never written
    const rResearch = spawnSync('node', [SCRIPT, p, 'stage=research'], { encoding: 'utf8' });
    assert.strictEqual(rResearch.status, 1, `stage=research: expected exit 1, got ${rResearch.status}`);
    assert.ok(rResearch.stdout.includes('missing file'), `stage=research: expected "missing file", got:\n${rResearch.stdout}`);

    const rSpec = spawnSync('node', [SCRIPT, p, 'stage=spec'], { encoding: 'utf8' });
    assert.strictEqual(rSpec.status, 1, `stage=spec: expected exit 1, got ${rSpec.status}`);
    assert.ok(rSpec.stdout.includes('missing file'), `stage=spec: expected "missing file", got:\n${rSpec.stdout}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ============================================================================
// A4: tdd->standard reclassification (PLAN.md contract:52-55) — P-T4 is tag-agnostic (already
// enforced; parseTasks never even reads the [tdd|standard] tag). The missing piece was the test.
// ============================================================================

check('A4: [tdd]->[standard] tag flip keeping the same scope= -> clean (not a rebind)', () => {
  const snap = tidPlan('- **T1** [tdd] scope=`email_sender` deps=[] covers=[AC-1]: old task\n');
  const plan = tidPlan('- **T1** [standard] scope=`email_sender` deps=[] covers=[AC-1]: reclassified, same scope\n');
  const v = tidRun({ plan, snap });
  assert.deepStrictEqual(v, [], `expected clean (tag flip alone is not a rebind), got:\n${v.join('\n')}`);
});

check('A4: [tdd]->[standard] tag flip PLUS a scope rebind -> still fails P-T4 (tag-agnostic)', () => {
  const snap = tidPlan('- **T1** [tdd] scope=`email_sender` deps=[] covers=[AC-1]: old task\n');
  const plan = tidPlan('- **T1** [standard] scope=`verify_recipient` deps=[] covers=[AC-1]: reclassified AND rebound\n');
  const v = tidRun({ plan, snap });
  assert.deepStrictEqual(v, [
    'PLAN.md: T1 rebound: scope was `email_sender` in the prior plan, now `verify_recipient` — restore the scope or retire T1 and mint a new id',
  ], `got:\n${v.join('\n')}`);
});

// ============================================================================
// BLOCKER 5 — plan.snap seat mismatch (split-root fixture): under worktree mode the snap
// (`.devloop/state/<slug>.plan.snap`) is machine state and stays MAIN-ROOT, while INTENT/SPEC/PLAN
// sit under the feature root — a SEPARATE root. `tidRun` above builds writer and reader in ONE
// mkdtemp root, which is exactly why it never caught this: the derived-from-INTENT-dir formula
// happens to land on the right place there. This fixture puts the snap under root A and the
// INTENT/SPEC/PLAN trio under a genuinely different root B, proving the explicit `snap=` param (not
// the derived path) is what makes the snap-diff family reachable once the roots split.
// ============================================================================

// `passSnapParam: false` reproduces the PRE-FIX behavior against the SAME split-root layout: the
// derived-from-INTENT-dir formula is still exactly what runs when the param is omitted (unchanged,
// by design, for in-tree callers) — so this is the real pre-fix code path, not a contrived revert.
function tidRunSplitRoot({ plan, spec = TID_SPEC, snap, passSnapParam = true }) {
  const rootA = mkwork(); // main root: holds .devloop/state/
  const rootB = mkwork(); // feature root: holds specs/<slug>/
  try {
    const specDir = join(rootB, 'specs', TID_SLUG);
    const stateDir = join(rootA, '.devloop', 'state');
    fs.mkdirSync(specDir, { recursive: true });
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(join(specDir, 'INTENT.md'), PLAN_INTENT);
    fs.writeFileSync(join(specDir, 'SPEC.md'), spec);
    fs.writeFileSync(join(specDir, 'PLAN.md'), plan);
    const snapPath = join(stateDir, `${TID_SLUG}.plan.snap`);
    fs.writeFileSync(snapPath, snap);
    return lint(join(specDir, 'INTENT.md'), 'plan', passSnapParam ? snapPath : undefined);
  } finally {
    fs.rmSync(rootA, { recursive: true, force: true });
    fs.rmSync(rootB, { recursive: true, force: true });
  }
}

check('BLOCKER 5 split-root: explicit snap= finds the cross-root snap -> P-T4 rebind fires', () => {
  const snap = tidPlan('- **T1** [tdd] scope=`email_sender` deps=[] covers=[AC-1]: old task\n');
  const plan = tidPlan('- **T1** [tdd] scope=`verify_recipient` deps=[] covers=[AC-1]: new task\n');
  const v = tidRunSplitRoot({ plan, snap, passSnapParam: true });
  assert.deepStrictEqual(v, [
    'PLAN.md: T1 rebound: scope was `email_sender` in the prior plan, now `verify_recipient` — restore the scope or retire T1 and mint a new id',
  ], `expected the P-T4 rebind to fire across split roots, got:\n${v.join('\n')}`);
});

// MUTATION EVIDENCE: same split-root layout, same fixture, but WITHOUT the explicit snap param —
// exercising the pre-fix derived-path formula. It never finds the cross-root snap, so all six
// snap-diff checks silently fail-open — this IS BLOCKER 5, reproduced via the real code path.
check('BLOCKER 5 split-root MUTATION: omitting snap= reproduces the pre-fix fail-open (P-T4 does NOT fire)', () => {
  const snap = tidPlan('- **T1** [tdd] scope=`email_sender` deps=[] covers=[AC-1]: old task\n');
  const plan = tidPlan('- **T1** [tdd] scope=`verify_recipient` deps=[] covers=[AC-1]: new task\n');
  const v = tidRunSplitRoot({ plan, snap, passSnapParam: false });
  assert.deepStrictEqual(v, [], `expected a SILENT fail-open (the pre-fix bug — nothing to diff against was found), got:\n${v.join('\n')}`);
});

// Every other snap-diff check also reaches across split roots (proving the whole family, not just
// P-T4): P-T0 aggregate zero-live, P-T4b anchor removal, P-T5 unretired drop, P-T6 ledger erasure,
// P-T7 high-water mark.
check('BLOCKER 5 split-root: P-T0 zero-live guard fires across split roots', () => {
  const snap = tidPlan('- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: build core\n');
  const plan = '# Plan: feature\n\n## Tasks\n\n## Complexity tracking\n<none>\n\n## Coverage gaps\n- AC-1: dropped\n';
  const v = tidRunSplitRoot({ plan, snap });
  assert.ok(has(v, '0 live tasks') && has(v, 'the prior plan had 1'), `expected P-T0 across split roots, got:\n${v.join('\n')}`);
});

check('BLOCKER 5 split-root: P-T4b anchor-removal fires across split roots', () => {
  const snap = tidPlan('- **T1** [tdd] scope=`config` deps=[] covers=[AC-1]: old task\n');
  const plan = tidPlan('- **T1** [standard] deps=[] covers=[AC-1]: new task, no scope\n');
  const v = tidRunSplitRoot({ plan, snap });
  assert.deepStrictEqual(v, [
    'PLAN.md: T1 lost its scope (was `config`) — keep the token or retire T1 and mint anew',
  ], `got:\n${v.join('\n')}`);
});

check('BLOCKER 5 split-root: P-T5 unretired-drop fires across split roots', () => {
  const snap = tidPlan(
    '- **T1** [tdd] scope=`run_due` deps=[] covers=[AC-1]: old task\n'
    + '- **T2** [tdd] scope=`b` deps=[] covers=[]: kept\n',
  );
  const plan = tidPlan('- **T2** [tdd] scope=`b` deps=[] covers=[AC-1]: kept\n');
  const v = tidRunSplitRoot({ plan, snap });
  assert.deepStrictEqual(v, [
    'PLAN.md: T1 (scope `run_due`) dropped without retirement — restore it, or retire it under ## Retired tasks and re-cover its ACs in another task or park them under ## Coverage gaps (retiring alone leaves the coverage rule firing, R5-N3)',
  ], `got:\n${v.join('\n')}`);
});

check('BLOCKER 5 split-root: P-T6 ledger-erasure fires across split roots', () => {
  const snap = tidPlan(
    '- **T2** [tdd] scope=`b` deps=[] covers=[AC-1]: kept\n',
    '## Retired tasks\n- (was T1) run_due: superseded by re-plan — merged into T2\n\n',
  );
  const plan = tidPlan('- **T2** [tdd] scope=`b` deps=[] covers=[AC-1]: kept\n');
  const v = tidRunSplitRoot({ plan, snap });
  assert.deepStrictEqual(v, [
    'PLAN.md: retired entry (was T1) vanished from ## Retired tasks — the ledger is append-only; restore the line',
  ], `got:\n${v.join('\n')}`);
});

check('BLOCKER 5 split-root: P-T7 high-water-mark fires across split roots', () => {
  const snap = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: kept\n'
    + '- **T9** [tdd] scope=`b` deps=[] covers=[]: kept too\n',
  );
  const plan = tidPlan(
    '- **T1** [tdd] scope=`a` deps=[] covers=[AC-1]: kept\n'
    + '- **T9** [tdd] scope=`b` deps=[] covers=[]: kept too\n'
    + '- **T5** [standard] deps=[] covers=[]: newly minted, but below the mark\n',
  );
  const v = tidRunSplitRoot({ plan, snap });
  assert.deepStrictEqual(v, [
    'PLAN.md: new task T5 is at/below the prior high-water mark T9 — number new tasks from T10',
  ], `got:\n${v.join('\n')}`);
});

// ---- CLI: the `snap=<path>` argv token (what the real skill call sites use) ----

check('cli: snap=<path> argv token finds a split-root snap via a real process', () => {
  const rootA = mkwork();
  const rootB = mkwork();
  try {
    const specDir = join(rootB, 'specs', TID_SLUG);
    const stateDir = join(rootA, '.devloop', 'state');
    fs.mkdirSync(specDir, { recursive: true });
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(join(specDir, 'INTENT.md'), PLAN_INTENT);
    fs.writeFileSync(join(specDir, 'SPEC.md'), TID_SPEC);
    fs.writeFileSync(join(specDir, 'PLAN.md'),
      tidPlan('- **T1** [tdd] scope=`verify_recipient` deps=[] covers=[AC-1]: new task\n'));
    const snapPath = join(stateDir, `${TID_SLUG}.plan.snap`);
    fs.writeFileSync(snapPath, tidPlan('- **T1** [tdd] scope=`email_sender` deps=[] covers=[AC-1]: old task\n'));
    const r = spawnSync('node', [SCRIPT, join(specDir, 'INTENT.md'), 'stage=plan', `snap=${snapPath}`], { encoding: 'utf8' });
    assert.strictEqual(r.status, 1, `expected exit 1 (rebind violation), got ${r.status}\n${r.stdout}`);
    assert.ok(r.stdout.includes('T1 rebound'), `expected a rebind violation, got:\n${r.stdout}`);
  } finally {
    fs.rmSync(rootA, { recursive: true, force: true });
    fs.rmSync(rootB, { recursive: true, force: true });
  }
});

check('cli: malformed snap token ("bogus", no snap= prefix) -> usage/exit1', () => {
  const work = mkwork();
  try {
    const p = writePair(work, GOLDEN_INTENT, null);
    const r = spawnSync('node', [SCRIPT, p, 'stage=plan', 'bogus'], { encoding: 'utf8' });
    assert.strictEqual(r.status, 1, `expected exit 1, got ${r.status}`);
    assert.ok(r.stdout.includes('usage'), `expected usage, got:\n${r.stdout}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
