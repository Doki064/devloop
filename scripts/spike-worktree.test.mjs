#!/usr/bin/env node
// Dogfood for spike-worktree.mjs — assert-based, no framework. Real git repo fixtures under
// os.tmpdir() so it NEVER touches the real repo. commit.gpgsign disabled per scratch repo. Mirrors
// agents/researcher.md:76-82.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'spike-worktree.mjs');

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
  return fs.mkdtempSync(join(tmpdir(), 'spikewt-'));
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

function run(cwd, args) {
  return spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8' });
}

function listWorktrees(dir) {
  return execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: dir, encoding: 'utf8' });
}

function listBranches(dir) {
  return execFileSync('git', ['branch', '--list'], { cwd: dir, encoding: 'utf8' });
}

check('create: prints an existing worktree dir as the only stdout', () => {
  const dir = mkwork();
  initGit(dir);

  const r = run(dir, ['create', 'my-slug', 'q1']);
  assert.strictEqual(r.status, 0, r.stderr);
  const printedPath = r.stdout.trim();
  assert.ok(fs.existsSync(printedPath), `printed path must exist on disk: ${printedPath}`);
  assert.ok(fs.statSync(printedPath).isDirectory());
  assert.ok(listWorktrees(dir).includes(printedPath), 'git must recognize it as a registered worktree');
  assert.match(listBranches(dir), /devloop-spike-my-slug-q1/);

  run(dir, ['remove', printedPath, 'devloop-spike-my-slug-q1']); // cleanup
  fs.rmSync(dir, { recursive: true, force: true });
});

check('create: stays under os.tmpdir(), never inside the repo tree', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, ['create', 'out-of-repo', 'q2']);
  assert.strictEqual(r.status, 0, r.stderr);
  const printedPath = r.stdout.trim();
  assert.ok(!printedPath.startsWith(dir), 'the spike worktree must NOT be created inside the repo dir');
  assert.ok(printedPath.startsWith(tmpdir()), 'the spike worktree must live under os.tmpdir()');
  run(dir, ['remove', printedPath, 'devloop-spike-out-of-repo-q2']); // cleanup
  fs.rmSync(dir, { recursive: true, force: true });
});

check('remove: cleans up both the worktree and the branch', () => {
  const dir = mkwork();
  initGit(dir);
  const r1 = run(dir, ['create', 'cleanup-slug', 'q3']);
  const wtPath = r1.stdout.trim();
  const branch = 'devloop-spike-cleanup-slug-q3';

  const r2 = run(dir, ['remove', wtPath, branch]);
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.ok(!fs.existsSync(wtPath), 'the worktree directory must be gone');
  assert.ok(!listWorktrees(dir).includes(wtPath), 'git must no longer list the worktree');
  assert.doesNotMatch(listBranches(dir), new RegExp(branch), 'the spike branch must be deleted');
  fs.rmSync(dir, { recursive: true, force: true });
});

check('remove: best-effort on an already-gone worktree/branch — still exits 0', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, ['remove', join(tmpdir(), 'never-existed-wt'), 'devloop-spike-never-real-q9']);
  assert.strictEqual(r.status, 0, r.stderr);
  fs.rmSync(dir, { recursive: true, force: true });
});

check('missing arguments -> exit 1', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, ['create', 'only-one-arg']);
  assert.strictEqual(r.status, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
