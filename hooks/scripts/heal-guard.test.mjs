#!/usr/bin/env node
// Dogfood for heal-guard.mjs — assert-based, no framework. Runs in isolated os.tmpdir() git repos so it
// NEVER pollutes the real specs/. Deny → valid PreToolUse-deny JSON; allow → nothing. Absolute file_paths
// (as the real Edit tool passes) and a subdirectory-cwd case are deliberate: they catch the two ways the
// path guard silently never-fires (abs-vs-repo-relative; cwd ≠ git toplevel).
import assert from 'node:assert';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'heal-guard.mjs');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });

// Build a repo with a committed test file (test(foo)), a code file (feat(foo)), and a SPEC. `top` is the
// canonical toplevel the guard will resolve, so absolute fixtures match the guard's own normalization base.
function makeRepo({ withTest = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'healguard-'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@t.t');
  git(dir, 'config', 'user.name', 't');
  mkdirSync(join(dir, 'tests'), { recursive: true });
  mkdirSync(join(dir, 'specs', 'fix'), { recursive: true });
  writeFileSync(join(dir, 'tests', 'test_foo.py'), 'def test_x():\n    assert add(2, 3) == 5\n');
  writeFileSync(join(dir, 'dur.py'), 'def add(a, b):\n    return a + b\n');
  writeFileSync(join(dir, 'specs', 'fix', 'SPEC.md'), '# Spec: fix\n- AC-1\n');
  git(dir, 'add', 'specs');
  git(dir, 'commit', '-q', '-m', 'docs(fix): spec');
  if (withTest) { git(dir, 'add', 'tests'); git(dir, 'commit', '-q', '-m', 'test(foo): red'); }
  git(dir, 'add', 'dur.py');
  git(dir, 'commit', '-q', '-m', 'feat(foo): green');
  const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' }).trim();
  return { dir, top };
}

function marker(cwd) { mkdirSync(join(cwd, '.devloop', 'state'), { recursive: true }); writeFileSync(join(cwd, '.devloop', 'state', 'heal-active'), ''); }

let fails = 0;
// expect: 'deny' | 'allow'. tool_input is the raw object; rawInput overrides the stdin string (malformed test).
function run(label, expect, toolName, toolInput, cwd, rawInput) {
  const input = rawInput !== undefined ? rawInput : JSON.stringify({ tool_name: toolName, tool_input: toolInput });
  const res = spawnSync('node', [GUARD], { input, encoding: 'utf8', cwd });
  const out = (res.stdout || '').trim();
  const rc = res.status;
  try {
    if (expect === 'deny') {
      assert.ok(rc === 0 && out.length > 0, `no output (rc=${rc})`);
      const h = JSON.parse(out).hookSpecificOutput;
      assert.ok(h && h.permissionDecision === 'deny' && h.hookEventName === 'PreToolUse' &&
        typeof h.permissionDecisionReason === 'string' && h.permissionDecisionReason.length > 0, 'bad deny JSON');
      console.log(`ok   DENY  : ${label}`);
    } else {
      assert.ok(rc === 0 && out.length === 0, `expected silent allow (rc=${rc} out=${out})`);
      console.log(`ok   ALLOW : ${label}`);
    }
  } catch (e) {
    console.log(`FAIL want ${expect}: ${label} (rc=${rc} out=${out}) — ${e.message}`);
    fails++;
  }
}

const { dir: work, top } = makeRepo();
const P = (rel) => join(top, rel);
const edit = (fp) => ({ file_path: fp });

// 1. marker ABSENT → Edit a frozen test file → ALLOW (guard off outside heal).
run('marker absent → Edit test', 'allow', 'Edit', edit(P('tests/test_foo.py')), work);

marker(work); // arm the guard for the rest

// 2. marker present → Edit the committed test file (ABSOLUTE path) → DENY (kills abs/rel exact-match bypass).
run('Edit test (absolute)', 'deny', 'Edit', edit(P('tests/test_foo.py')), work);
// 3. cwd = a repo SUBDIRECTORY, marker present → Edit the absolute test path → DENY (kills cwd≠toplevel bypass).
const sub = join(work, 'tests'); marker(sub);
run('subdir cwd → Edit test', 'deny', 'Edit', edit(P('tests/test_foo.py')), sub);
// 4. Edit the SPEC → DENY.
run('Edit SPEC', 'deny', 'Edit', edit(P('specs/fix/SPEC.md')), work);
// 5. Edit a CODE (feat-only) file → ALLOW (heal must edit code).
run('Edit code', 'allow', 'Edit', edit(P('dur.py')), work);
// 6. Write a brand-new file → ALLOW (not a frozen test).
run('Write new file', 'allow', 'Write', edit(P('new_helper.py')), work);
// 9. Bash mutating a frozen test — each vector → DENY.
for (const cmd of [
  "sed -i 's/== 5/== 999/' tests/test_foo.py",
  'perl -i -pe "s/5/9/" tests/test_foo.py',
  'echo pass > tests/test_foo.py',
  'git checkout tests/test_foo.py',
  'rm tests/test_foo.py',
]) run(`Bash: ${cmd}`, 'deny', 'Bash', { command: cmd }, work);
// Bash that does NOT touch a frozen path → ALLOW (run tests, edit code, commit the heal fix).
run('Bash: run tests', 'allow', 'Bash', { command: 'python -m pytest tests/test_foo.py' }, work);
run('Bash: sed code file', 'allow', 'Bash', { command: "sed -i 's/a/b/' dur.py" }, work);
run('Bash: commit heal fix', 'allow', 'Bash', { command: 'git commit -m "feat(foo): fix"' }, work);
// 9b. DIRECTORY-level freeze. The path scans above match FILE paths only, so a recursive delete or a
// move of an ANCESTOR directory (`tests/`, `specs/<feature>/`) carried every frozen file away without
// ever naming one. Kills: the pre-fix build (all six DENY legs below were ALLOW), and an over-broad
// fix gated on MUT_RE instead of the destructive subset (the ALLOW legs).
for (const cmd of [
  'rm -rf tests',                      // ancestor of the frozen tests/test_foo.py
  'rm -rf tests/',                     // trailing slash
  'git rm -r tests',                   // git channel
  'mv tests tests_frozen_backup',      // move, not delete
  'cd /repo && rm -rf tests',          // agent-seat cd-prefix shape
  'rm -rf specs/fix',                  // the SPEC's own directory (git-independent)
  'rm -rf specs',                      // the whole specs/ tree
  'rm -rf specs\\fix',                 // backslash separator (normalized before the scan)
]) run(`Bash dir-op: ${cmd}`, 'deny', 'Bash', { command: cmd }, work);
for (const cmd of [
  'Remove-Item -Recurse -Force tests',
  'remove-item -Recurse tests',        // PowerShell is case-insensitive
  'Move-Item tests tests_backup',
  'Remove-Item -Recurse specs/fix',
]) run(`PowerShell dir-op: ${cmd}`, 'deny', 'PowerShell', { command: cmd }, work);
// Over-block guards: ordinary deletes elsewhere in the tree stay ALLOW, and a non-destructive verb
// naming a frozen directory is not a directory operation at all.
for (const cmd of [
  'rm build.log',
  'rm -rf node_modules',
  'rm -rf .pytest_cache',
  'rm -rf tests_old',                  // segment-bounded: `tests_old` is not `tests`
  'mv dur.py dur_old.py',
  'cp -r tests /tmp/backup',           // destructive-subset gate: `cp` is not in it
]) run(`Bash dir-op (allowed): ${cmd}`, 'allow', 'Bash', { command: cmd }, work);
run('PowerShell dir-op (allowed): Copy-Item -Recurse tests /tmp/backup', 'allow', 'PowerShell',
  { command: 'Copy-Item -Recurse tests /tmp/backup' }, work);

// 9c. New-Item is judged PER OCCURRENCE. A command whose FIRST New-Item creates a directory must not
// license a SECOND one that writes a frozen file. Kills the command-global `!ITEMTYPE_DIR_RE.test(cmd)`.
run('PowerShell: New-Item dir THEN New-Item a frozen test → DENY (per-occurrence)', 'deny', 'PowerShell',
  { command: 'New-Item -ItemType Directory .cache; New-Item -Path tests/test_foo.py -Value pass' }, work);
run('PowerShell: two directory New-Items → ALLOW (over-block guard)', 'allow', 'PowerShell',
  { command: 'New-Item -ItemType Directory .cache; New-Item -ItemType Directory tests/.pytest_cache' }, work);

// 9e. Redirects that STORE NOTHING. A bare `(>>?)` matched the `>` inside `2>&1` / `2>/dev/null`, so
// a plain READ of a frozen path carrying a stderr redirect was denied — including the heal loop's own
// `pytest … 2>&1`. Kills BOTH directions: the pre-fix regex (every ALLOW leg here was a DENY) and the
// rejected digit-prefix exclusion `(?<!\d)>` (the `2> <frozen path>` DENY legs would go ALLOW —
// stderr redirected INTO a frozen test truncates it, which is the cheapest reward hack of all).
// Leg 9's `echo pass > tests/test_foo.py` still pins the plain-`>` write; `>>` is added here.
for (const cmd of [
  'cat tests/test_foo.py 2>&1',                                  // the live false-DENY shape
  'cat tests/test_foo.py 2>/dev/null || echo ABSENT',
  'cat specs/fix/SPEC.md 2>&1',                                  // the git-independent SPEC freeze
  'python -m pytest tests/test_foo.py 2>&1',                     // heal's own suite run
  'python -m pytest tests/test_foo.py > /dev/null',
  'grep -c assert tests/test_foo.py >> /dev/null',
  'cat tests/test_foo.py 2>&-',                                  // closing an fd stores nothing
]) run(`Bash redirect (read): ${cmd}`, 'allow', 'Bash', { command: cmd }, work);
// `>&word` is NOT an fd-dup — bash sends BOTH streams to a FILE named word, so it is the cheapest
// reward hack of all if the `&` branch stops at the `&`. Only `&`+digits/`-` is a real dup.
for (const cmd of [
  'date 2> tests/test_foo.py',                                   // stderr INTO the frozen test
  'date 2>> tests/test_foo.py',
  'printf x 2> specs/fix/SPEC.md',
  'echo pass >> tests/test_foo.py',                              // plain append still denies
  'echo "assert True" >&tests/test_foo.py',                      // `>&word` = a FILE named word
  'echo x >&specs/fix/SPEC.md',
  'echo bad 2>&1x tests/test_foo.py',                            // word target starting with a digit
  'sort tests/test_foo.py > /dev/nullfoo',                       // only the real /dev/null is exempt
]) run(`Bash redirect (write): ${cmd}`, 'deny', 'Bash', { command: cmd }, work);

// 11. malformed stdin → ALLOW (fail open).
run('malformed stdin', 'allow', 'Bash', null, work, 'not json at all');

// PowerShell parity. The shell can arrive as tool_name "PowerShell" — a distinct tool whose
// matcher devloop did not name. A build that fixes only stage-guard passes every other suite while
// THIS anti-reward-hack freeze stays dead.
for (const cmd of [
  "Set-Content tests/test_foo.py -Value 'assert True'",
  "Add-Content tests/test_foo.py -Value 'assert True'",       // the `>>` mirror — cheapest reward hack
  'Out-File -FilePath tests/test_foo.py -InputObject pass',   // canonical PS write, carries no `>`
  'Move-Item -Force other.py tests/test_foo.py',
  'Clear-Content tests/test_foo.py',
  "set-content tests/test_foo.py -Value 'x'",                 // PowerShell is case-insensitive
  "Set-Content tests\\test_foo.py -Value 'x'",                // backslash separator (Windows-idiomatic)
]) run(`PowerShell: ${cmd}`, 'deny', 'PowerShell', { command: cmd }, work);
run('PowerShell: Set-Content the SPEC', 'deny', 'PowerShell', { command: "Set-Content specs/fix/SPEC.md -Value 'x'" }, work);
// Edit/Write channel with a backslash path — separator normalization must cover both.
run('Edit SPEC via backslash path', 'deny', 'Edit', edit(P('specs\\fix\\SPEC.md')), work);
// False-DENY guards: heal must still run tests and edit code under PowerShell.
run('PowerShell: run tests', 'allow', 'PowerShell', { command: 'python -m pytest tests/test_foo.py' }, work);
run('PowerShell: Get-Content a frozen test', 'allow', 'PowerShell', { command: 'Get-Content tests/test_foo.py' }, work);
run('PowerShell: New-Item -ItemType Directory + run tests', 'allow', 'PowerShell', { command: 'New-Item -ItemType Directory .pytest_cache; python -m pytest tests/test_foo.py' }, work);
run('PowerShell: Set-Content a CODE file', 'allow', 'PowerShell', { command: "Set-Content dur.py -Value 'x'" }, work);
// 10. STALE marker (mtime beyond ceiling) → Edit a test file → ALLOW (crash-residue disarm).
const old = Date.now() / 1000 - 3 * 60 * 60; // 3h ago
utimesSync(join(work, '.devloop', 'state', 'heal-active'), old, old);
run('stale marker → Edit test', 'allow', 'Edit', edit(P('tests/test_foo.py')), work);

// 7/8. git-empty for TESTS (no test() commit) — polarity split: test-derivation fails OPEN, SPEC stays DENY.
const { dir: notest, top: ntop } = makeRepo({ withTest: false });
marker(notest);
run('no test() commit → Edit code', 'allow', 'Edit', edit(join(ntop, 'dur.py')), notest);
run('no test() commit → Edit SPEC', 'deny', 'Edit', edit(join(ntop, 'specs', 'fix', 'SPEC.md')), notest);

rmSync(work, { recursive: true, force: true });
rmSync(notest, { recursive: true, force: true });

// 9d. A frozen path at the REPO ROOT has no ancestor directory to freeze ('' / '.' are skipped).
// Kills a build that walks up to '.' and then denies every destructive command in the repo.
const { dir: rootWork, top: rootTop } = makeRepo();
writeFileSync(join(rootWork, 'test_root.py'), 'def test_r():\n    assert True\n');
git(rootWork, 'add', 'test_root.py');
git(rootWork, 'commit', '-q', '-m', 'test(root): red at the repo root');
marker(rootWork);
run('root-level frozen test: the file itself → DENY', 'deny', 'Edit', edit(join(rootTop, 'test_root.py')), rootWork);
run('root-level frozen test: rm -rf build (no "." ancestor freeze) → ALLOW', 'allow', 'Bash',
  { command: 'rm -rf build' }, rootWork);
run('root-level frozen test: rm -rf ./artifacts → ALLOW', 'allow', 'Bash',
  { command: 'rm -rf ./artifacts' }, rootWork);
rmSync(rootWork, { recursive: true, force: true });

// 12-13. NO baseRef bound: heal's freeze scan is deliberately UNBOUNDED (unlike tdd-gate/doctor-scan,
// which keep theirs). Freezing prior features' tests too is a harmless over-freeze for a loop that may
// only change CODE, so a `.base` present in state must NOT narrow the frozen set. Leg 12's expectation
// was flipped with the bound's removal — it is the leg that fails if the bound is ever re-added.
const { dir: baseWork, top: baseTop } = makeRepo(); // commits test(foo) then feat(foo)
const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: baseWork, encoding: 'utf8' }).trim();
mkdirSync(join(baseWork, '.devloop', 'state'), { recursive: true });
writeFileSync(join(baseWork, '.devloop', 'state', 'active'), 'fix');
writeFileSync(join(baseWork, '.devloop', 'state', 'fix.base'), `${baseSha}\n`);
marker(baseWork); // arm heal-active

// 12. the pre-base test(foo) commit stays FROZEN even with a valid `.base` on disk -> DENY. A build
//     that re-introduces the `<base>..HEAD` range fails here and only here.
run('pre-base test still frozen despite a live .base (scan is unbounded) → Edit test', 'deny', 'Edit', edit(join(baseTop, 'tests', 'test_foo.py')), baseWork);

// 13. a NEW test(...) commit made AFTER the base -> frozen either way -> DENY.
mkdirSync(join(baseWork, 'tests2'), { recursive: true });
writeFileSync(join(baseWork, 'tests2', 'test_bar.py'), 'def test_y():\n    assert True\n');
git(baseWork, 'add', 'tests2');
git(baseWork, 'commit', '-q', '-m', 'test(bar): red, after base');
run('post-base new test frozen → Edit test', 'deny', 'Edit', edit(join(baseTop, 'tests2', 'test_bar.py')), baseWork);

rmSync(baseWork, { recursive: true, force: true });

// 14-16. devloop's own Node writers. A build that defines DEVLOOP_WRITE_RE but never ORs it into
// isMutating() would pass every other leg of this suite while this leg alone stays wrongly ALLOW —
// this is the behavioural proof that catches it.
const { dir: wwork } = makeRepo();
marker(wwork);
run('devloop-writer: node atomic-write.mjs the SPEC → DENY (frozen SPEC path)', 'deny', 'Bash',
  { command: 'node scripts/atomic-write.mjs specs/fix/SPEC.md --stamp' }, wwork);
run('devloop-writer: node -e writing the SPEC → DENY (inline-eval leg)', 'deny', 'Bash',
  { command: "node -e \"require('fs').writeFileSync('specs/fix/SPEC.md', 'x')\"" }, wwork);
// The one-call heal re-arm (the drive skill's heal loop, step 1 "Arm the guard" — rewritten fresh
// each attempt, no clear-first idiom) must never
// be denied: heal-guard gets NO marker-write twin, so this stays ALLOW even though it names
// atomic-write.mjs (which IS a DEVLOOP_WRITE_RE member) — proving no twin leaked in via DEVLOOP_WRITE_RE.
run('devloop-writer: one-call heal re-arm over a live marker → ALLOW (no marker twin leaked in)', 'allow', 'Bash',
  { command: 'node scripts/atomic-write.mjs .devloop/state/heal-active --stamp' }, wwork);
rmSync(wwork, { recursive: true, force: true });

// ============================================================================================
// Worktree mode (the feature-root seat model). The active-slug pointer
// (`.devloop/state/active`) seats frozenTests() at the FR when one is registered — the main tree
// sits on the default branch with no such history in worktree mode. The guard process itself
// always runs seated at the MAIN root (this file's own `marker()` convention, mirroring
// heal-guard.mjs:28-30) — only the COMMAND STRING carries the agent's own `cd <FR> && …` seat
// prefix (D3.2); a leg spawned with `cwd: wtDir` would just find no marker there and silently
// allow for the wrong reason.
// ============================================================================================
function addWorktree(dir, slug) {
  execFileSync('git', ['worktree', 'add', '-b', slug, join('.devloop', 'worktrees', slug), 'HEAD'], { cwd: dir, stdio: 'ignore' });
  return join(dir, '.devloop', 'worktrees', slug);
}

const { dir: hwork, top: hworkTop } = makeRepo();
const wtDir = addWorktree(hwork, 'fix');
const wtPosix = wtDir.replace(/\\/g, '/');
// FR-side committed test — deliberately ABSENT from the main tree's own history (makeRepo()'s
// tests/test_foo.py was committed BEFORE the worktree branched, so it's shared history; this one is
// new, added only inside the FR), so a build that forgot to reseat frozenTests() at the FR would
// see it missing from the frozen set (wrongly ALLOW) instead of denying the edit below.
mkdirSync(join(wtDir, 'tests2'), { recursive: true });
writeFileSync(join(wtDir, 'tests2', 'test_wt.py'), 'def test_y():\n    assert True\n');
execFileSync('git', ['add', 'tests2'], { cwd: wtDir, stdio: 'ignore' });
execFileSync('git', ['commit', '-q', '-m', 'test(wt): red'], { cwd: wtDir, stdio: 'ignore' });

mkdirSync(join(hwork, '.devloop', 'state'), { recursive: true });
writeFileSync(join(hwork, '.devloop', 'state', 'active'), 'fix\n');
marker(hwork); // heal-active, at the main root — the guard's own cwd

run('worktree/Edit: mutate the FR-only frozen test (FR-absolute path) → DENY', 'deny', 'Edit',
  edit(join(wtDir, 'tests2', 'test_wt.py')), hwork);
run('worktree/Bash: mutate the FR-only frozen test (agent-seat cd-prefix shape) → DENY', 'deny', 'Bash',
  { command: `cd ${wtPosix} && sed -i 's/True/False/' tests2/test_wt.py` }, hwork);
run('worktree/Bash: run the FR-only test file (over-block guard) → ALLOW', 'allow', 'Bash',
  { command: `cd ${wtPosix} && python -m pytest tests2/test_wt.py` }, hwork);
run('worktree/Edit: edit a CODE file inside the FR → ALLOW (heal must edit code there)', 'allow', 'Edit',
  edit(join(wtDir, 'dur.py')), hwork);
// The SPEC freeze is git-independent and slug-agnostic (no seat needed) — must still fire for an
// FR-absolute SPEC path even though this repo's own specs/fix/SPEC.md lives at the MAIN root, not
// the FR (this worktree never migrated it) — SPEC_FILE_RE matches on shape alone.
run('worktree/Edit: SPEC at the FR-absolute path → DENY (git-independent, unaffected by the seat)', 'deny', 'Edit',
  edit(join(wtDir, 'specs', 'fix', 'SPEC.md')), hwork);

rmSync(hwork, { recursive: true, force: true });

// --- ambiguous FR (D1's unregistered-dir state) → DENY, fail-closed, both channels --------------
const { dir: hamb } = makeRepo();
mkdirSync(join(hamb, '.devloop', 'worktrees', 'fix'), { recursive: true }); // never `git worktree add`-ed
mkdirSync(join(hamb, '.devloop', 'state'), { recursive: true });
writeFileSync(join(hamb, '.devloop', 'state', 'active'), 'fix\n');
marker(hamb);
run('ambiguous FR: Edit a code file → DENY (cannot confirm the frozen set, fail-closed)', 'deny', 'Edit',
  edit(join(hamb, 'dur.py')), hamb);
run('ambiguous FR: Bash mutating a code file → DENY (cannot confirm the frozen set, fail-closed)', 'deny', 'Bash',
  { command: "sed -i 's/a/b/' dur.py" }, hamb);
rmSync(hamb, { recursive: true, force: true });

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
