#!/usr/bin/env node
// Dogfood for worktree-start.mjs — assert-based, no framework. Real git repo fixtures under
// os.tmpdir() so it NEVER touches the real repo. commit.gpgsign disabled per scratch repo. Every
// enforced arm gets a mutation check: a row that FAILS if the arm's no-write/exact-write
// guarantee breaks, not just a happy-path exit-code check.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'worktree-start.mjs');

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
  return fs.mkdtempSync(join(tmpdir(), 'wtstart-'));
}

function initGit(dir) {
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: dir });
  fs.writeFileSync(join(dir, 'README.md'), 'root\n');
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
}

function headSha(dir) {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
}

function currentBranch(dir) {
  return execFileSync('git', ['branch', '--show-current'], { cwd: dir, encoding: 'utf8' }).trim();
}

function worktreeListRaw(dir) {
  return execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: dir, encoding: 'utf8' });
}

function commitCount(dir) {
  return execFileSync('git', ['log', '--oneline'], { cwd: dir, encoding: 'utf8' }).trim().split('\n').length;
}

function run(cwd, args) {
  return spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8' });
}

// === Arm 5: create ===

check('create arm: no branch, no worktree -> creates branch + worktree from current HEAD, prints abs path', () => {
  const dir = mkwork();
  initGit(dir);
  const preHead = headSha(dir);

  const r = run(dir, ['feat-create']);
  assert.strictEqual(r.status, 0, r.stderr);
  const wt = r.stdout.trim();
  assert.ok(fs.existsSync(wt), 'printed worktree path must exist');
  assert.ok(fs.existsSync(join(dir, '.devloop', 'state', 'feat-create.base')), '.base must be written on create');
  assert.strictEqual(fs.readFileSync(join(dir, '.devloop', 'state', 'feat-create.base'), 'utf8').trim(), preHead, '.base must equal the pre-create HEAD');
  assert.match(worktreeListRaw(dir), /branch refs\/heads\/feat-create/);
  // the user's checkout (main) is left untouched — no branch switch in the main tree
  assert.strictEqual(currentBranch(dir), 'main');
});

check('create arm re-run: second call for the SAME slug is the reuse arm (idempotent, no re-write)', () => {
  const dir = mkwork();
  initGit(dir);

  const r1 = run(dir, ['feat-repeat']);
  assert.strictEqual(r1.status, 0, r1.stderr);
  const basePath = join(dir, '.devloop', 'state', 'feat-repeat.base');
  const firstBase = fs.readFileSync(basePath, 'utf8');
  const commitsAfterFirst = commitCount(dir);

  const r2 = run(dir, ['feat-repeat']);
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.strictEqual(r2.stdout.trim(), r1.stdout.trim(), 'reuse must print the same abs path');
  assert.strictEqual(fs.readFileSync(basePath, 'utf8'), firstBase, '.base must not be rewritten on reuse');
  assert.strictEqual(commitCount(dir), commitsAfterFirst, 'reuse must not add any commits (no re-run of gitignore/migration)');
});

// === Arm 4: attach ===

check('attach arm: branch exists, checked out nowhere -> worktree attached, NO .base written', () => {
  const dir = mkwork();
  initGit(dir);
  execFileSync('git', ['branch', 'feat-attach'], { cwd: dir });

  const r = run(dir, ['feat-attach']);
  assert.strictEqual(r.status, 0, r.stderr);
  const wt = r.stdout.trim();
  assert.ok(fs.existsSync(wt));
  assert.ok(!fs.existsSync(join(dir, '.devloop', 'state', 'feat-attach.base')), '.base must NOT be written on attach');
  assert.match(worktreeListRaw(dir), /branch refs\/heads\/feat-attach/);
});

// === Arm 1: reuse (worktree already registered) ===

check('reuse arm: worktree already registered -> prints its abs path, no new writes', () => {
  const dir = mkwork();
  initGit(dir);
  const r1 = run(dir, ['feat-reuse']);
  const wt1 = r1.stdout.trim();
  const commitsAfterCreate = commitCount(dir);

  const r2 = run(dir, ['feat-reuse']);
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.strictEqual(r2.stdout.trim(), wt1);
  assert.strictEqual(commitCount(dir), commitsAfterCreate, 'reuse must not commit anything');
});

// === Arm 2: degrade ===

check('degrade arm: slug branch checked out in the MAIN tree -> prints literal in-tree, exit 0, no worktree created', () => {
  const dir = mkwork();
  initGit(dir);
  execFileSync('git', ['switch', '-c', 'feat-degrade'], { cwd: dir, stdio: 'ignore' });

  const r = run(dir, ['feat-degrade']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), 'in-tree');
  assert.ok(!fs.existsSync(join(dir, '.devloop', 'worktrees', 'feat-degrade')), 'degrade must not create a worktree');
  assert.ok(!fs.existsSync(join(dir, '.devloop', 'state', 'feat-degrade.base')), 'degrade must not write .base (caller runs branch-start itself)');
});

// === Arm 3: STOP ===

check('STOP arm: slug branch checked out in ANOTHER worktree -> exit 1, stderr names the holder, NO .base and NO worktree for slug', () => {
  const dir = mkwork();
  initGit(dir);
  const elsewhere = fs.mkdtempSync(join(tmpdir(), 'wtstart-elsewhere-'));
  fs.rmdirSync(elsewhere); // git worktree add wants the target absent
  execFileSync('git', ['worktree', 'add', '-b', 'feat-stop', elsewhere, 'HEAD'], { cwd: dir, stdio: 'ignore' });

  const r = run(dir, ['feat-stop']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /already checked out in another worktree/);
  assert.match(r.stderr, new RegExp(elsewhere.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.ok(!fs.existsSync(join(dir, '.devloop', 'worktrees', 'feat-stop')), 'STOP must leave no worktree under .devloop/worktrees/');
  assert.ok(!fs.existsSync(join(dir, '.devloop', 'state', 'feat-stop.base')), 'STOP must leave no .base');

  execFileSync('git', ['worktree', 'remove', '--force', elsewhere], { cwd: dir, stdio: 'ignore' });
});

// === Arm 0: ambiguous dir (fail-closed, D1) ===

check('ambiguous dir: exists but not a registered worktree -> exit 1, NO writes attempted', () => {
  const dir = mkwork();
  initGit(dir);
  fs.mkdirSync(join(dir, '.devloop', 'worktrees', 'feat-ghost'), { recursive: true });

  const r = run(dir, ['feat-ghost']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /ambiguous/);
  assert.ok(!fs.existsSync(join(dir, '.devloop', 'state', 'feat-ghost.base')), 'ambiguous must not write .base');
});

// === Migration ===

check('migration: uncommitted main-root specs/<slug>/ moves into the worktree on create', () => {
  const dir = mkwork();
  initGit(dir);
  fs.mkdirSync(join(dir, 'specs', 'feat-migrate'), { recursive: true });
  fs.writeFileSync(join(dir, 'specs', 'feat-migrate', 'SPEC.md'), 'uncommitted spec\n');

  const r = run(dir, ['feat-migrate']);
  assert.strictEqual(r.status, 0, r.stderr);
  const wt = r.stdout.trim();
  assert.ok(!fs.existsSync(join(dir, 'specs', 'feat-migrate')), 'main-root specs/<slug> must be gone after migration');
  assert.ok(!fs.existsSync(join(dir, 'specs')), 'an emptied specs/ parent leaves no husk at main root');
  assert.strictEqual(fs.readFileSync(join(wt, 'specs', 'feat-migrate', 'SPEC.md'), 'utf8'), 'uncommitted spec\n');
});

check('migration merges over a checked-out copy, main-root uncommitted bytes win file-by-file', () => {
  const dir = mkwork();
  initGit(dir);
  fs.mkdirSync(join(dir, 'specs', 'feat-merge'), { recursive: true });
  fs.writeFileSync(join(dir, 'specs', 'feat-merge', 'SPEC.md'), 'committed original\n');
  const r1 = run(dir, ['feat-merge']); // create + migrate; commit the specs inside the worktree
  const wt = r1.stdout.trim();
  execFileSync('git', ['add', '-A'], { cwd: wt, stdio: 'ignore' });
  execFileSync('git', ['commit', '-q', '-m', 'commit specs'], { cwd: wt });
  execFileSync('git', ['worktree', 'remove', '--force', wt], { cwd: dir, stdio: 'ignore' });

  // main-root reacquires uncommitted specs/<slug>/ (front-door window write) that both overrides
  // the checked-out file and adds a new one
  fs.mkdirSync(join(dir, 'specs', 'feat-merge'), { recursive: true });
  fs.writeFileSync(join(dir, 'specs', 'feat-merge', 'SPEC.md'), 'UNCOMMITTED OVERRIDE\n');
  fs.writeFileSync(join(dir, 'specs', 'feat-merge', 'EXTRA.md'), 'new uncommitted file\n');

  const r2 = run(dir, ['feat-merge']); // attach arm (branch exists, unattached) + migrate-merge
  assert.strictEqual(r2.status, 0, r2.stderr);
  const wt2 = r2.stdout.trim();
  assert.strictEqual(fs.readFileSync(join(wt2, 'specs', 'feat-merge', 'SPEC.md'), 'utf8'), 'UNCOMMITTED OVERRIDE\n', 'main-root bytes must win over the checked-out copy');
  assert.strictEqual(fs.readFileSync(join(wt2, 'specs', 'feat-merge', 'EXTRA.md'), 'utf8'), 'new uncommitted file\n');
  assert.ok(!fs.existsSync(join(dir, 'specs', 'feat-merge')), 'main-root specs/<slug> must be cleared after merge');
});

// === Tracked migration (BLOCKER 4): specs/<slug>/ sources that are TRACKED (not just
// uncommitted) at main root — the revision-cycle re-drive shape the old suite never set up. A
// tracked source must reach the FR but must NOT be deleted from the user's checkout. ===

function commitPath(dir, relPath, cwd = dir) {
  execFileSync('git', ['add', relPath], { cwd });
  execFileSync('git', ['commit', '-q', '-m', `track ${relPath}`], { cwd });
}

// Scoped to specs/ — .devloop/state/ picks up incidental untracked scaffolding (.base files etc.)
// this migration logic doesn't own; the assertion is about specs/<slug>/, not the whole tree.
function gitStatusPorcelain(dir) {
  return execFileSync('git', ['status', '--porcelain', '--', 'specs'], { cwd: dir, encoding: 'utf8' });
}

check('tracked-spec revision: a TRACKED specs/<slug>/ at main root reaches the FR and the main-root checkout stays clean (no deletions)', () => {
  const dir = mkwork();
  initGit(dir);
  fs.mkdirSync(join(dir, 'specs', 'feat-tracked'), { recursive: true });
  fs.writeFileSync(join(dir, 'specs', 'feat-tracked', 'SPEC.md'), 'tracked spec v1\n');
  commitPath(dir, 'specs/feat-tracked/SPEC.md');
  const statusBefore = gitStatusPorcelain(dir);
  assert.strictEqual(statusBefore, '', 'precondition: main root must be clean before the run');

  const r = run(dir, ['feat-tracked']);
  assert.strictEqual(r.status, 0, r.stderr);
  const wt = r.stdout.trim();
  assert.strictEqual(fs.readFileSync(join(wt, 'specs', 'feat-tracked', 'SPEC.md'), 'utf8'), 'tracked spec v1\n', 'FR must have the tracked source');
  assert.ok(fs.existsSync(join(dir, 'specs', 'feat-tracked', 'SPEC.md')), 'a tracked source must NOT be deleted from the main-root checkout');
  assert.strictEqual(gitStatusPorcelain(dir), '', 'main-root checkout must stay clean — no staged/unstaged deletions of the tracked source');
});

check('front-door attach: a TRACKED IMPORT.md at main root reaches the FR on the attach arm, and main root keeps it', () => {
  const dir = mkwork();
  initGit(dir);
  // the branch already exists (a prior drive session), checked out nowhere -> attach arm
  execFileSync('git', ['branch', 'feat-frontdoor'], { cwd: dir });
  fs.mkdirSync(join(dir, 'specs', 'feat-frontdoor'), { recursive: true });
  fs.writeFileSync(join(dir, 'specs', 'feat-frontdoor', 'IMPORT.md'), 'front-door import\n');
  commitPath(dir, 'specs/feat-frontdoor/IMPORT.md');

  const r = run(dir, ['feat-frontdoor']);
  assert.strictEqual(r.status, 0, r.stderr);
  const wt = r.stdout.trim();
  assert.strictEqual(fs.readFileSync(join(wt, 'specs', 'feat-frontdoor', 'IMPORT.md'), 'utf8'), 'front-door import\n', 'FR must receive the tracked front-door file');
  assert.ok(fs.existsSync(join(dir, 'specs', 'feat-frontdoor', 'IMPORT.md')), 'main root must keep the tracked front-door file');
  assert.strictEqual(gitStatusPorcelain(dir), '', 'main-root checkout must stay clean after the attach arm');
});

check('tracked-and-modified source: FR gets the modified bytes, main root is restored to HEAD (not left half-deleted)', () => {
  const dir = mkwork();
  initGit(dir);
  fs.mkdirSync(join(dir, 'specs', 'feat-mod'), { recursive: true });
  fs.writeFileSync(join(dir, 'specs', 'feat-mod', 'SPEC.md'), 'v1 committed\n');
  commitPath(dir, 'specs/feat-mod/SPEC.md');
  fs.writeFileSync(join(dir, 'specs', 'feat-mod', 'SPEC.md'), 'v2 uncommitted edit\n'); // tracked AND modified, unstaged

  const r = run(dir, ['feat-mod']);
  assert.strictEqual(r.status, 0, r.stderr);
  const wt = r.stdout.trim();
  assert.strictEqual(fs.readFileSync(join(wt, 'specs', 'feat-mod', 'SPEC.md'), 'utf8'), 'v2 uncommitted edit\n', 'FR must get the modified bytes');
  assert.strictEqual(fs.readFileSync(join(dir, 'specs', 'feat-mod', 'SPEC.md'), 'utf8'), 'v1 committed\n', 'main root must be restored to HEAD, not left modified or deleted');
  assert.strictEqual(gitStatusPorcelain(dir), '', 'main-root checkout must stay clean — the modification must not linger as a diff');
});

// === Gitignore ===

check('gitignore: clean tree -> line appended and committed', () => {
  const dir = mkwork();
  initGit(dir);
  const before = commitCount(dir);

  const r = run(dir, ['feat-gi-clean']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(join(dir, '.gitignore'), 'utf8').trim(), '.devloop/worktrees/');
  assert.strictEqual(commitCount(dir), before + 1, 'exactly one gitignore commit must land');
  const log = execFileSync('git', ['log', '-1', '--format=%s'], { cwd: dir, encoding: 'utf8' }).trim();
  assert.strictEqual(log, 'chore(devloop): ignore worktrees dir');
});

check('gitignore: already contains the line (from a prior slug) -> no second commit', () => {
  const dir = mkwork();
  initGit(dir);
  run(dir, ['feat-gi-first']);
  const before = commitCount(dir);

  run(dir, ['feat-gi-second']);
  assert.strictEqual(commitCount(dir), before, 'the line is already present — no redundant commit');
});

check('gitignore: dirty .gitignore -> append skipped, warns to stderr, exit 0, file untouched, no commit', () => {
  const dir = mkwork();
  initGit(dir);
  fs.writeFileSync(join(dir, '.gitignore'), 'node_modules/\n');
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-q', '-m', 'add gitignore'], { cwd: dir });
  fs.appendFileSync(join(dir, '.gitignore'), 'user-in-flight-edit/\n'); // uncommitted dirty edit
  const dirtyContent = fs.readFileSync(join(dir, '.gitignore'), 'utf8');
  const before = commitCount(dir);

  const r = run(dir, ['feat-gi-dirty']);
  assert.strictEqual(r.status, 0, r.stderr); // best-effort: warn, never fail the run
  assert.match(r.stderr, /gitignore has local changes/);
  assert.strictEqual(fs.readFileSync(join(dir, '.gitignore'), 'utf8'), dirtyContent, '.gitignore must be untouched');
  assert.strictEqual(commitCount(dir), before, 'no commit must land when .gitignore is dirty');
});

// === Misc ===

check('missing slug argument -> exit 1', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, []);
  assert.strictEqual(r.status, 1);
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
