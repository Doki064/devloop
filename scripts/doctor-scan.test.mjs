#!/usr/bin/env node
// Dogfood for doctor-scan.mjs — assert-based, no framework. Every case isolated in its own
// os.tmpdir() dir so it NEVER touches the real repo. Covers every branch of the consistent-prefix
// repair rule, the stale-pointer check, and both dirtyTree/committedMarkers git signals.
import assert from 'node:assert';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { doctorScan } from './doctor-scan.mjs';

const SCRIPT = join(import.meta.dirname, 'doctor-scan.mjs');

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

async function checkAsync(label, fn) {
  try {
    await fn();
    console.log(`ok   : ${label}`);
  } catch (e) {
    console.log(`FAIL : ${label} — ${e.message}`);
    fails++;
  }
}

let stubCounter = 0;
// Phase-4-slice-2 staleLearnDocs fixtures need doctor-scan.mjs's top-level `import('./learn-stale.mjs')`
// to resolve to a stub — that import is relative to doctor-scan.mjs's OWN directory (scripts/), not cwd,
// and the real scripts/learn-stale.mjs may not exist yet in this working copy (a separate builder's
// slice). So: copy doctor-scan.mjs + its intent-lint.mjs dependency (node-builtins-only, safe to copy)
// into an isolated tmpdir alongside a stub learn-stale.mjs, then import THAT copy — exercises the
// "module present, returns stale docs" branch without ever writing into the real scripts/ dir.
async function loadStubbedDoctorScan(learnStaleSource) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'doctorscan-stub-'));
  fs.copyFileSync(join(import.meta.dirname, 'doctor-scan.mjs'), join(dir, 'doctor-scan.mjs'));
  fs.copyFileSync(join(import.meta.dirname, 'intent-lint.mjs'), join(dir, 'intent-lint.mjs'));
  fs.writeFileSync(join(dir, 'learn-stale.mjs'), learnStaleSource);
  const mod = await import(`${pathToFileURL(join(dir, 'doctor-scan.mjs')).href}?stub=${stubCounter++}`);
  return { doctorScan: mod.doctorScan, dir };
}

function mkwork() {
  return fs.mkdtempSync(join(tmpdir(), 'doctorscan-'));
}

function initGit(dir) {
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  fs.writeFileSync(join(dir, '.gitkeep'), '');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
}

// Markers live under the gitignored machine-state home, NOT alongside the committed feature docs.
function touchMarker(dir, slug, name) {
  const p = join(dir, '.devloop', 'state', slug, name);
  fs.mkdirSync(join(dir, '.devloop', 'state', slug), { recursive: true });
  fs.writeFileSync(p, '');
  return p;
}

function touchArtifact(dir, slug, name) {
  fs.mkdirSync(join(dir, 'specs', slug), { recursive: true });
  fs.writeFileSync(join(dir, 'specs', slug, name), '# content');
}

// PLAN-writing fixture helper (rewrittenTddHistory rows) — touchArtifact writes fixed '# content'
// only; these rows need real PLAN.md task lines (`[tdd]`/`[standard]` tag + `` scope=`x` `` token).
function writePlan(dir, slug, content) {
  fs.mkdirSync(join(dir, 'specs', slug), { recursive: true });
  fs.writeFileSync(join(dir, 'specs', slug, 'PLAN.md'), content);
}

// Commits a distinct file (new name each call, so there's always a real diff to commit) with the
// given subject — used to build feat(<scope>)/test(<scope>) commit-history fixtures. `git add
// <file>` deliberately, NOT `-A`: these rows also carry untracked specs/PLAN.md + .devloop/state
// markers, which `-A` would sweep into the commit and trip the UNRELATED committed-marker BLOCK.
let commitCounter = 0;
function commitSubject(dir, subject) {
  const name = `commit-${commitCounter++}.txt`;
  fs.writeFileSync(join(dir, name), subject);
  execFileSync('git', ['add', name], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', subject], { cwd: dir });
}

// Schema-valid INTENT.md (lints clean bare — see intent-lint.mjs) used by the front-end guard fixtures.
// route param lets guard 2 flip Q1 to route=research without a RESEARCH.md sibling.
function cleanIntent(route = 'user') {
  return `# Intent: test feature

## Goal
A test feature for doctor-scan fixtures.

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
- **Q1** [scope] route=${route} affects=SPEC split="a vs b": Some question?

## Answers
- **Q1**: an answer.
`;
}

function writeIntent(dir, slug, content) {
  fs.mkdirSync(join(dir, 'specs', slug), { recursive: true });
  fs.writeFileSync(join(dir, 'specs', slug, 'INTENT.md'), content);
}

// 1. Consistent: spec.done+plan.done + SPEC.md+PLAN.md present -> CLEAN, staleMarkers empty.
check('1. consistent full prefix -> CLEAN', () => {
  const work = mkwork();
  try {
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'spec.done');
    touchMarker(work, 'foo', 'plan.done');
    const result = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(result.staleMarkers, []);
    assert.strictEqual(result.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 2. SPEC-missing: spec.done+plan.done+implement.done present, SPEC.md absent.
check('2. SPEC.md missing -> all three markers stale, --fix deletes all, verdict ISSUES', () => {
  const work = mkwork();
  try {
    const s = touchMarker(work, 'foo', 'spec.done');
    const p = touchMarker(work, 'foo', 'plan.done');
    const i = touchMarker(work, 'foo', 'implement.done');
    // no SPEC.md, no PLAN.md
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(
      scan.staleMarkers,
      ['.devloop/state/foo/implement.done', '.devloop/state/foo/plan.done', '.devloop/state/foo/spec.done'].sort()
    );
    assert.strictEqual(scan.verdict, 'BLOCK'); // unresolved (no fix)

    const fixed = doctorScan('foo', { cwd: work, fix: true });
    assert.deepStrictEqual(fixed.staleMarkers, []);
    assert.strictEqual(fixed.verdict, 'ISSUES');
    assert.strictEqual(fs.existsSync(s), false);
    assert.strictEqual(fs.existsSync(p), false);
    assert.strictEqual(fs.existsSync(i), false);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 3. PLAN-missing: SPEC.md present, PLAN.md absent, plan.done+implement.done present (no spec.done).
check('3. PLAN.md missing -> plan+implement.done stale (not spec.done)', () => {
  const work = mkwork();
  try {
    touchArtifact(work, 'foo', 'SPEC.md');
    const p = touchMarker(work, 'foo', 'plan.done');
    const i = touchMarker(work, 'foo', 'implement.done');
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(
      scan.staleMarkers,
      ['.devloop/state/foo/implement.done', '.devloop/state/foo/plan.done'].sort()
    );
    assert.ok(!scan.staleMarkers.includes('.devloop/state/foo/spec.done'));

    const fixed = doctorScan('foo', { cwd: work, fix: true });
    assert.deepStrictEqual(fixed.staleMarkers, []);
    assert.strictEqual(fs.existsSync(p), false);
    assert.strictEqual(fs.existsSync(i), false);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 4. Stale marker + fix=false -> BLOCK, nothing deleted.
check('4. stale marker without --fix -> BLOCK, marker untouched', () => {
  const work = mkwork();
  try {
    const s = touchMarker(work, 'foo', 'spec.done');
    // SPEC.md absent -> spec.done stale
    const scan = doctorScan('foo', { cwd: work, fix: false });
    assert.strictEqual(scan.verdict, 'BLOCK');
    assert.ok(scan.staleMarkers.includes('.devloop/state/foo/spec.done'));
    assert.strictEqual(fs.existsSync(s), true);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 5. Non-monotonic, artifacts present: spec.done absent, plan.done present, SPEC.md+PLAN.md present.
check('5. non-monotonic but artifact-consistent -> CLEAN, staleMarkers empty', () => {
  const work = mkwork();
  try {
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'plan.done'); // spec.done deliberately absent
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 6. Stale pointer: .devloop/state/active -> "ghost-slug" whose specs/ghost-slug/ absent.
check('6. stale .devloop/state/active pointer -> stalePointer true, --fix clears it', () => {
  const work = mkwork();
  try {
    fs.mkdirSync(join(work, '.devloop', 'state'), { recursive: true });
    fs.writeFileSync(join(work, '.devloop', 'state', 'active'), 'ghost-slug');
    const scan = doctorScan('foo', { cwd: work });
    assert.strictEqual(scan.stalePointer, true);

    const fixed = doctorScan('foo', { cwd: work, fix: true });
    assert.strictEqual(fixed.stalePointer, false);
    assert.strictEqual(fs.existsSync(join(work, '.devloop', 'state', 'active')), false);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 7. Dirty tree (git repo, uncommitted change) -> dirtyTree true, BLOCK, --fix does not touch it.
check('7. dirty tree -> BLOCK, --fix never touches uncommitted change', () => {
  const work = mkwork();
  try {
    initGit(work);
    const dirtyFile = join(work, 'dirty.txt');
    fs.writeFileSync(dirtyFile, 'uncommitted');
    const scan = doctorScan('foo', { cwd: work });
    assert.strictEqual(scan.dirtyTree, true);
    assert.strictEqual(scan.verdict, 'BLOCK');

    doctorScan('foo', { cwd: work, fix: true });
    assert.strictEqual(fs.readFileSync(dirtyFile, 'utf8'), 'uncommitted');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 8. Committed state: git-add + commit a .devloop/state/<slug>/spec.done (force-added past the ignore
//    in a real repo). The attended-ISSUES / auto-BLOCK split is existing behavior and must survive.
check('8. committed state marker -> attended ISSUES (not forced BLOCK), auto BLOCK', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'spec.done'); // consistent -> not stale
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'add marker'], { cwd: work });

    const attended = doctorScan('foo', { cwd: work, mode: 'attended' });
    assert.deepStrictEqual(attended.committedMarkers, ['.devloop/state/foo/spec.done']);
    assert.strictEqual(attended.verdict, 'ISSUES');

    const auto = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.deepStrictEqual(auto.committedMarkers, ['.devloop/state/foo/spec.done']);
    assert.strictEqual(auto.verdict, 'BLOCK');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 9. No markers (fresh) -> CLEAN.
check('9. fresh dir, no markers -> CLEAN', () => {
  const work = mkwork();
  try {
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.dirtyTree, false);
    assert.strictEqual(scan.stalePointer, false);
    assert.deepStrictEqual(scan.committedMarkers, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 10. REGRESSION: mid-pipeline resume in a git repo — devloop's own untracked artifacts + markers must
//     NOT count as the user's dirty tree (else doctor BLOCKs every resume). Case 7 proves a real user
//     untracked file DOES still count, so this only suppresses devloop's own specs/ + .devloop/state/ noise.
check('10. untracked specs/ artifacts + .done markers -> NOT dirty, CLEAN', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md'); // untracked (drive commits these only at its last step)
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'spec.done'); // untracked resume markers
    touchMarker(work, 'foo', 'plan.done');
    fs.mkdirSync(join(work, '.devloop', 'state'), { recursive: true });
    fs.writeFileSync(join(work, '.devloop', 'state', 'active'), 'foo'); // machine state (foo exists -> not stale)
    const scan = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.strictEqual(scan.dirtyTree, false); // the regression: was true before the machine-noise filter
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.stalePointer, false);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 11. Committed stale marker: a tracked spec.done with SPEC.md absent. --fix must NOT delete it (would
//     dirty a clean tree + mutate committed state) — it stays in staleMarkers, verdict BLOCK, surfaced.
check('11. committed stale marker -> --fix leaves it, verdict BLOCK', () => {
  const work = mkwork();
  try {
    initGit(work);
    const s = touchMarker(work, 'foo', 'spec.done'); // SPEC.md absent -> stale
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'commit stale marker'], { cwd: work });
    const fixed = doctorScan('foo', { cwd: work, fix: true, mode: 'attended' });
    assert.strictEqual(fs.existsSync(s), true); // NOT deleted
    assert.ok(fixed.staleMarkers.includes('.devloop/state/foo/spec.done')); // still surfaced
    assert.deepStrictEqual(fixed.fixed, []); // nothing removed
    assert.strictEqual(fixed.verdict, 'BLOCK'); // unresolved stale keeps it blocking
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 12. --fix on a DIRTY tree must NOT delete the orphan marker (preserve resume state, never discard):
//     the tree is BLOCK anyway, and if the user restores a deleted artifact the marker must still be
//     there so a completed (maybe interactive) stage isn't needlessly re-run. Defer fixes to a clean run.
check('12. --fix during dirty tree -> orphan marker preserved, verdict BLOCK', () => {
  const work = mkwork();
  try {
    initGit(work);
    const userFile = join(work, 'app.txt');
    fs.writeFileSync(userFile, 'v1');
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'app'], { cwd: work });
    fs.writeFileSync(userFile, 'v2'); // tracked modification -> dirty tree
    const orphan = touchMarker(work, 'foo', 'spec.done'); // untracked orphan (SPEC.md absent)
    const scan = doctorScan('foo', { cwd: work, fix: true, mode: 'auto' });
    assert.strictEqual(scan.dirtyTree, true);
    assert.strictEqual(scan.verdict, 'BLOCK');
    assert.strictEqual(fs.existsSync(orphan), true); // NOT deleted (deferred to a clean-tree run)
    assert.deepStrictEqual(scan.fixed, []);
    assert.ok(scan.staleMarkers.includes('.devloop/state/foo/spec.done')); // still surfaced
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 13. INTENT.md present with a shape violation (## Goal removed) -> auto BLOCK, attended ISSUES,
//     intentLintViolations names the violation (both modes asserted on the same fixture).
check('13. INTENT.md shape violation -> auto BLOCK, attended ISSUES, intentLintViolations names it', () => {
  const work = mkwork();
  try {
    const noGoal = cleanIntent().replace('## Goal\nA test feature for doctor-scan fixtures.\n\n', '');
    writeIntent(work, 'foo', noGoal);

    const auto = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.strictEqual(auto.verdict, 'BLOCK');
    assert.ok(auto.intentLintViolations.some((v) => v.includes('Goal')), `expected a Goal violation, got:\n${auto.intentLintViolations.join('\n')}`);

    const attended = doctorScan('foo', { cwd: work, mode: 'attended' });
    assert.strictEqual(attended.verdict, 'ISSUES');
    assert.ok(attended.intentLintViolations.some((v) => v.includes('Goal')), `expected a Goal violation, got:\n${attended.intentLintViolations.join('\n')}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 14. INTENT.md clean, carrying a route=research question with NO sibling RESEARCH.md -> field [],
//     verdict CLEAN unchanged. Pins the BARE lint(path) contract: a build that passed a stage token
//     (stage=research) would emit the RESEARCH coverage violation on exactly this shape and fail here.
check('14. clean INTENT.md w/ route=research Q + no RESEARCH.md sibling -> field [], verdict CLEAN', () => {
  const work = mkwork();
  try {
    writeIntent(work, 'foo', cleanIntent('research'));
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.intentLintViolations, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 15. INTENT.md absent -> intentLintViolations [] and every pre-existing field + verdict unchanged
//     versus today's scan on the same (fresh, no-INTENT) fixture. Field-scoped, not byte-identical JSON
//     (the new field legitimately appears) — kills an unconditional lint call whose missing-file
//     violation would pollute the field and flip the verdict.
check('15. INTENT.md absent -> intentLintViolations [], all pre-existing fields/verdict unchanged', () => {
  const work = mkwork();
  try {
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.dirtyTree, false);
    assert.strictEqual(scan.stalePointer, false);
    assert.deepStrictEqual(scan.committedMarkers, []);
    assert.deepStrictEqual(scan.fixed, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
    assert.deepStrictEqual(scan.intentLintViolations, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 16. research.done marker present, INTENT.md absent -> verdict CLEAN. Front-end markers (discuss.done,
//     research.done) must NOT join the consistent-prefix stale-marker rule — the all-Clear state (no
//     INTENT.md means the front end was skipped entirely) must not read as stale.
check('16. research.done present, INTENT.md absent -> verdict CLEAN (front-end marker not stale-gated)', () => {
  const work = mkwork();
  try {
    touchMarker(work, 'foo', 'research.done');
    const scan = doctorScan('foo', { cwd: work });
    assert.strictEqual(scan.verdict, 'CLEAN');
    assert.deepStrictEqual(scan.intentLintViolations, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 17. Committed discuss.done pins that the `.devloop/state` git pathspec already catches front-end
//     markers like any other committed marker (existing suite stays green byte-identically alongside).
check('17. committed discuss.done -> surfaces as a committed marker like any other, verdict ISSUES', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchMarker(work, 'foo', 'discuss.done');
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'add discuss.done'], { cwd: work });
    const scan = doctorScan('foo', { cwd: work, mode: 'attended' });
    assert.ok(scan.committedMarkers.includes('.devloop/state/foo/discuss.done'));
    assert.strictEqual(scan.verdict, 'ISSUES');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 18. Phase-4 slice 2: no scripts/learn-stale.mjs in this working copy (may not exist yet — a
//     separate builder's slice) -> staleLearnDocs stays [] and every pre-existing field/verdict is
//     unchanged from the pre-integration scan (guards the "missing module never crashes doctor" degrade).
check('18. no docs/learn module -> staleLearnDocs [], verdict/fields unchanged', () => {
  const work = mkwork();
  try {
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.staleLearnDocs, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.dirtyTree, false);
    assert.strictEqual(scan.stalePointer, false);
    assert.deepStrictEqual(scan.committedMarkers, []);
    assert.deepStrictEqual(scan.intentLintViolations, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 19. Phase-4 slice 2: stale learn docs -> ISSUES in BOTH modes, NEVER BLOCK (the explicit contrast
//     with intentLintViolations, which IS auto-BLOCK — check 13). A fresh-status doc in the same
//     learnStale() result must NOT appear in staleLearnDocs (only 'stale' entries are surfaced).
await checkAsync('19. stale learn docs -> ISSUES in auto AND attended, never BLOCK', async () => {
  const work = mkwork();
  let stub;
  try {
    stub = await loadStubbedDoctorScan(`
      export function learnStale(cwd) {
        return {
          docs: [
            { file: 'docs/learn/OVERVIEW.md', status: 'stale', reason: 'drift', evidence: 'src/foo.js modified since sha' },
            { file: 'docs/learn/CONVENTIONS.md', status: 'fresh', reason: null, evidence: null },
          ],
          foreign: [],
        };
      }
    `);
    const auto = stub.doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.deepStrictEqual(auto.staleLearnDocs, [
      { file: 'docs/learn/OVERVIEW.md', reason: 'drift', evidence: 'src/foo.js modified since sha' },
    ]);
    assert.strictEqual(auto.verdict, 'ISSUES'); // NEVER BLOCK, even in auto mode

    const attended = stub.doctorScan('foo', { cwd: work, mode: 'attended' });
    assert.strictEqual(attended.staleLearnDocs.length, 1);
    assert.strictEqual(attended.verdict, 'ISSUES');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    if (stub) fs.rmSync(stub.dir, { recursive: true, force: true });
  }
});

// 20. CLI --mode enum: an out-of-enum value (`Auto`, `bogus`, or a missing value) must be a usage
//     error + exit 1, NEVER a scan. Before the guard it matched neither the `auto` nor the `attended`
//     branch, silently downgrading this fixture's committed-marker BLOCK to CLEAN (`--mode auto` ->
//     BLOCK vs `--mode Auto` -> CLEAN on the same bytes). Same fixture as check 8.
check('20. CLI: bogus --mode -> usage error + exit 1 (never a silent CLEAN)', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'spec.done');
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'add marker'], { cwd: work });

    const auto = spawnSync('node', [SCRIPT, 'foo', '--mode', 'auto'], { cwd: work, encoding: 'utf8' });
    assert.strictEqual(auto.status, 0, `--mode auto: expected exit 0, got ${auto.status}\n${auto.stderr}`);
    assert.ok(JSON.parse(auto.stdout).verdict === 'BLOCK', `--mode auto: expected BLOCK, got:\n${auto.stdout}`);

    for (const bad of ['Auto', 'bogus']) {
      const r = spawnSync('node', [SCRIPT, 'foo', '--mode', bad], { cwd: work, encoding: 'utf8' });
      assert.strictEqual(r.status, 1, `--mode ${bad}: expected exit 1, got ${r.status}\n${r.stdout}`);
      assert.ok(r.stderr.includes('usage:'), `--mode ${bad}: expected usage on stderr, got:\n${r.stderr}`);
      assert.strictEqual(r.stdout.trim(), '', `--mode ${bad}: expected no scan output, got:\n${r.stdout}`);
    }

    const noValue = spawnSync('node', [SCRIPT, 'foo', '--mode'], { cwd: work, encoding: 'utf8' });
    assert.strictEqual(noValue.status, 1, `--mode w/o value: expected exit 1, got ${noValue.status}`);
    assert.ok(noValue.stderr.includes('usage:'), `--mode w/o value: expected usage, got:\n${noValue.stderr}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 21. CLI --mode absent -> unchanged default of 'attended' (the same committed-marker fixture reads
//     ISSUES, not the auto BLOCK of check 20) — pins that the enum guard didn't change the default.
check('21. CLI: --mode absent -> defaults to attended (ISSUES, not BLOCK)', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'spec.done');
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'add marker'], { cwd: work });

    const r = spawnSync('node', [SCRIPT, 'foo'], { cwd: work, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `expected exit 0, got ${r.status}\n${r.stderr}`);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.verdict, 'ISSUES');
    assert.ok(out.committedMarkers.includes('.devloop/state/foo/spec.done'), `expected the committed marker, got:\n${r.stdout}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 22. THE namespace guard: `.devloop/` is NOT machine noise wholesale — the two committed-shape
//     durables live there, so an untracked one is a real uncommitted file and MUST read dirty. A build
//     that kept the old wholesale `.devloop/` prefix passes every case above and fails only here.
//     (Also pins the `--untracked-files=all` companion: with plain porcelain both files collapse to a
//     single unclassifiable `?? .devloop/` line.)
for (const durable of ['ROADMAP.md', 'CONSTITUTION.md']) {
  check(`22. untracked .devloop/${durable} -> dirty tree, BLOCK`, () => {
    const work = mkwork();
    try {
      initGit(work);
      fs.mkdirSync(join(work, '.devloop'), { recursive: true });
      fs.writeFileSync(join(work, '.devloop', durable), '# durable\n');
      const scan = doctorScan('foo', { cwd: work, mode: 'auto' });
      assert.strictEqual(scan.dirtyTree, true);
      assert.strictEqual(scan.verdict, 'BLOCK');
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });
}

// 23. The other half of the re-key: untracked machine state under state/ and archive/ IS noise, even
//     for names doctor never writes itself (any file under those two roots).
check('23. untracked .devloop/state/* + .devloop/archive/* -> NOT dirty, CLEAN', () => {
  const work = mkwork();
  try {
    initGit(work);
    fs.mkdirSync(join(work, '.devloop', 'state'), { recursive: true });
    fs.writeFileSync(join(work, '.devloop', 'state', 'whatever'), '');
    fs.mkdirSync(join(work, '.devloop', 'archive', 'x', 'y'), { recursive: true });
    fs.writeFileSync(join(work, '.devloop', 'archive', 'x', 'y', 'SPEC.md'), '# archived');
    const scan = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.strictEqual(scan.dirtyTree, false);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 24. The committed-state pathspec is scoped to `.devloop/state` ONLY: the two durables are SUPPOSED
//     to be tracked. A build that greps all of `.devloop/` for tracked files fails here.
check('24. tracked .devloop/ROADMAP.md + CONSTITUTION.md -> no committed-state finding, CLEAN', () => {
  const work = mkwork();
  try {
    initGit(work);
    fs.mkdirSync(join(work, '.devloop'), { recursive: true });
    fs.writeFileSync(join(work, '.devloop', 'ROADMAP.md'), '# roadmap\n');
    fs.writeFileSync(join(work, '.devloop', 'CONSTITUTION.md'), '# principles\n');
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'chore: bootstrap durables'], { cwd: work });
    const scan = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.deepStrictEqual(scan.committedMarkers, []);
    assert.strictEqual(scan.dirtyTree, false);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 25. THE pre-spec-resume guard: a live pointer whose slug has ONLY the marker home. Under the
//     namespace layout the first marker write creates `.devloop/state/<slug>/` while `specs/<slug>/`
//     appears only once spec writes SPEC.md — so a liveness test that asks about `specs/` alone calls
//     this LIVE pointer stale and `--fix` deletes what drive just wrote. Check 6 keeps the true case
//     (a ghost slug with NEITHER home) honest.
check('25. active pointer w/ only .devloop/state/<slug>/ markers (pre-spec resume) -> NOT stale, CLEAN', () => {
  const work = mkwork();
  try {
    touchMarker(work, 'foo', 'discuss.done'); // marker home exists; specs/foo/ deliberately absent
    fs.writeFileSync(join(work, '.devloop', 'state', 'active'), 'foo');
    const scan = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.strictEqual(scan.stalePointer, false);
    assert.strictEqual(scan.verdict, 'CLEAN');

    const fixed = doctorScan('foo', { cwd: work, fix: true, mode: 'auto' });
    assert.strictEqual(fs.existsSync(join(work, '.devloop', 'state', 'active')), true); // pointer survives --fix
    assert.deepStrictEqual(fixed.fixed, []);
    assert.strictEqual(fixed.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 26-34. rewrittenTddHistory (Phase-4.5 slice C) — plan §Slice C rows (a)-(i). None of checks 1-25
//    assert the FULL result object (always field-scoped), so the new field is additive-safe and
//    every pre-existing check stays valid unchanged alongside these.

// (a) intact pair (test committed before its feat) -> [].
check('26 (row a). intact TDD pair -> rewrittenTddHistory []', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`a1` deps=[] covers=[AC-1]: do a thing\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'test(a1): add failing test');
    commitSubject(work, 'feat(a1): implement a1');
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (b) squash-destroyed test (feat present, no test) -> scope listed, ISSUES in BOTH modes, never
//    BLOCK (the check-19 both-modes pattern, test.mjs:453-481).
check('26 (row b). squash-destroyed test(<scope>) -> listed, ISSUES both modes never BLOCK', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`b1` deps=[] covers=[AC-1]: do a thing\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'feat(b1): implement b1'); // no preceding test(b1) commit — the destroyed pair

    const auto = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.deepStrictEqual(auto.rewrittenTddHistory, ['b1']);
    assert.strictEqual(auto.verdict, 'ISSUES'); // NEVER BLOCK, even in auto mode

    const attended = doctorScan('foo', { cwd: work, mode: 'attended' });
    assert.deepStrictEqual(attended.rewrittenTddHistory, ['b1']);
    assert.strictEqual(attended.verdict, 'ISSUES');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (c) wrong order: test(<scope>) committed AFTER (newer than) the feat -> listed (positional check).
check('26 (row c). test(<scope>) newer than feat(<scope>) -> listed', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`c1` deps=[] covers=[AC-1]: do a thing\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'feat(c1): implement c1');
    commitSubject(work, 'test(c1): add test after the fact'); // newer than the feat -> no OLDER test
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, ['c1']);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (d) standard-only PLAN -> [] (a standard task legitimately commits feat(<scope>) with no test).
check('26 (row d). standard-only PLAN -> []', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [standard] scope=`d1` deps=[] covers=[AC-1]: do a thing\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'feat(d1): standard task, no test needed');
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (e) plan.done absent (post-ship idle) -> [] — even with a firing history present.
check('26 (row e). plan.done absent -> [] (post-ship idle window closed)', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`e1` deps=[] covers=[AC-1]: do a thing\n');
    // plan.done deliberately NOT written
    commitSubject(work, 'feat(e1): implement e1'); // firing history present, still must not fire
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (f) PLAN.md absent -> [] — even with a firing history present.
check('26 (row f). PLAN.md absent -> []', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchMarker(work, 'foo', 'plan.done');
    // specs/foo/PLAN.md deliberately NOT written
    commitSubject(work, 'feat(f1): implement f1'); // firing history present, still must not fire
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (g) mid-implement RED-only (test committed, no feat yet) -> [].
check('26 (row g). mid-implement RED-only (test, no feat) -> []', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`g1` deps=[] covers=[AC-1]: do a thing\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'test(g1): add failing test'); // no feat yet
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (h) shared scope across two [tdd] rows in ONE PLAN, WITH a firing history present (feat, no test)
//    -> [] (not evaluated — round-4: without the firing history this row passes vacuously).
check('26 (row h). scope shared by two [tdd] rows in one PLAN -> [] (ambiguous, not evaluated)', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(
      work,
      'foo',
      '- **T1** [tdd] scope=`h1` deps=[] covers=[AC-1]: first task\n' +
      '- **T2** [tdd] scope=`h1` deps=[] covers=[AC-2]: second task\n'
    );
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'feat(h1): implement h1'); // firing history present, still must not fire
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (i) scope unique in the scanned PLAN but ALSO present in a SIBLING slug's PLAN, WITH the same
//    firing history -> [] (a slug-scoped exactly-one build fails this row — the repo-wide guard's
//    discriminator, round-3/4).
check('26 (row i). scope unique in scanned PLAN but present in a SIBLING PLAN -> [] (repo-wide guard)', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`i1` deps=[] covers=[AC-1]: do a thing\n');
    writePlan(work, 'bar', '- **T1** [standard] scope=`i1` deps=[] covers=[AC-1]: unrelated sibling task\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'feat(i1): implement i1'); // firing history present, still must not fire
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
