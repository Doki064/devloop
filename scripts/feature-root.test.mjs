#!/usr/bin/env node
// Dogfood for feature-root.mjs — assert-based, no framework. Real git repo fixtures under
// os.tmpdir() so it NEVER touches the real repo. commit.gpgsign disabled per scratch repo.
// Read-only helper: no fixture here ever asserts a write happened.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveFeatureRoot } from './feature-root.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'feature-root.mjs');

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
  return fs.mkdtempSync(join(tmpdir(), 'featureroot-'));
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

function addWorktree(dir, slug) {
  execFileSync('git', ['worktree', 'add', '-b', slug, join('.devloop', 'worktrees', slug), 'HEAD'], { cwd: dir, stdio: 'ignore' });
}

function run(cwd, args) {
  return spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8' });
}

// --- resolveFeatureRoot() export, direct calls ---

check('export: dir absent -> in-tree, root = cwd', () => {
  const dir = mkwork();
  initGit(dir);
  const r = resolveFeatureRoot('no-such-feature', dir);
  assert.strictEqual(r.state, 'in-tree');
  assert.strictEqual(r.root, dir);
});

check('export: dir present + registered worktree -> worktree, root = that abs path', () => {
  const dir = mkwork();
  initGit(dir);
  addWorktree(dir, 'my-feature');
  const r = resolveFeatureRoot('my-feature', dir);
  assert.strictEqual(r.state, 'worktree');
  assert.strictEqual(fs.realpathSync(r.root), fs.realpathSync(join(dir, '.devloop', 'worktrees', 'my-feature')));
});

check('export: dir present but NOT registered (git succeeds, no match) -> ambiguous', () => {
  const dir = mkwork();
  initGit(dir);
  fs.mkdirSync(join(dir, '.devloop', 'worktrees', 'ghost'), { recursive: true }); // never registered via `git worktree add`
  const r = resolveFeatureRoot('ghost', dir);
  assert.strictEqual(r.state, 'ambiguous');
  assert.strictEqual(r.root, dir);
});

check('export: dir present but git itself fails (not a repo) -> ambiguous', () => {
  const dir = mkwork(); // deliberately never git-init'd
  fs.mkdirSync(join(dir, '.devloop', 'worktrees', 'ghost'), { recursive: true });
  const r = resolveFeatureRoot('ghost', dir);
  assert.strictEqual(r.state, 'ambiguous');
  assert.strictEqual(r.root, dir);
});

check('export: a DIFFERENT slug\'s registered worktree does not satisfy this slug -> in-tree', () => {
  const dir = mkwork();
  initGit(dir);
  addWorktree(dir, 'other-feature');
  const r = resolveFeatureRoot('my-feature', dir);
  assert.strictEqual(r.state, 'in-tree');
});

// --- CLI ---

check('CLI: worktree state -> prints abs path, exit 0', () => {
  const dir = mkwork();
  initGit(dir);
  addWorktree(dir, 'my-feature');
  const r = run(dir, ['my-feature']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.realpathSync(r.stdout.trim()), fs.realpathSync(join(dir, '.devloop', 'worktrees', 'my-feature')));
});

check('CLI: in-tree state -> prints nothing, exit 0', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, ['no-such-feature']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
});

check('CLI: ambiguous state -> exit 2, stderr message, nothing on stdout', () => {
  const dir = mkwork();
  initGit(dir);
  fs.mkdirSync(join(dir, '.devloop', 'worktrees', 'ghost'), { recursive: true });
  const r = run(dir, ['ghost']);
  assert.strictEqual(r.status, 2, r.stderr);
  assert.strictEqual(r.stdout, '');
  assert.match(r.stderr, /ambiguous/);
});

check('CLI: missing slug argument -> exit 1', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, []);
  assert.strictEqual(r.status, 1);
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
