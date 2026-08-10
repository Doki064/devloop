#!/usr/bin/env node
// Dogfood for commit-if-staged.mjs — assert-based, no framework. Real git repo fixtures under
// os.tmpdir() so it NEVER touches the real repo. commit.gpgsign disabled per scratch repo.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'commit-if-staged.mjs');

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
  return fs.mkdtempSync(join(tmpdir(), 'commitstaged-'));
}

function initGit(dir) {
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: dir });
}

function writeFile(dir, relPath, content) {
  const p = join(dir, relPath);
  fs.mkdirSync(dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

function commitAll(dir, msg) {
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', msg], { cwd: dir });
}

function headSubject(dir) {
  return execFileSync('git', ['log', '-1', '--format=%s'], { cwd: dir, encoding: 'utf8' }).trim();
}

function headSha(dir) {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
}

function run(cwd, args, opts = {}) {
  return spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8', ...opts });
}

check('nothing staged (no changes at all) -> exit 0, no commit', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'specs/x/SPEC.md', 'v1\n');
  commitAll(dir, 'init');
  const before = headSha(dir);

  const r = run(dir, ['--path', 'specs/x/SPEC.md', '-m', 'docs(x): pipeline artifacts']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(headSha(dir), before, 'HEAD must not move — nothing was staged');
  fs.rmSync(dir, { recursive: true, force: true });
});

check('a real diff -> commit exists with the exact subject', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'specs/y/SPEC.md', 'v1\n');
  commitAll(dir, 'init');
  writeFile(dir, 'specs/y/SPEC.md', 'v2 — modified\n');

  const r = run(dir, ['--path', 'specs/y/SPEC.md', '-m', 'docs(y): pipeline artifacts']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(headSubject(dir), 'docs(y): pipeline artifacts');
  fs.rmSync(dir, { recursive: true, force: true });
});

check('multiple --path args are all git-added', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'specs/z/SPEC.md', 'v1\n');
  writeFile(dir, 'specs/z/PLAN.md', 'v1\n');
  commitAll(dir, 'init');
  writeFile(dir, 'specs/z/SPEC.md', 'v2\n');
  writeFile(dir, 'specs/z/PLAN.md', 'v2\n');

  const r = run(dir, ['--path', 'specs/z/SPEC.md', '--path', 'specs/z/PLAN.md', '-m', 'docs(z): pipeline artifacts']);
  assert.strictEqual(r.status, 0, r.stderr);
  const changed = execFileSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: dir, encoding: 'utf8' })
    .trim().split('\n').sort();
  assert.deepStrictEqual(changed, ['specs/z/PLAN.md', 'specs/z/SPEC.md']);
  fs.rmSync(dir, { recursive: true, force: true });
});

check('a NEW untracked path also counts as staged -> commit made', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'README.md', 'root\n');
  commitAll(dir, 'init');
  writeFile(dir, 'specs/w/IMPORT.md', 'brand new\n');

  const r = run(dir, ['--path', 'specs/w/IMPORT.md', '-m', 'docs(w): AC mapping']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(headSubject(dir), 'docs(w): AC mapping');
  fs.rmSync(dir, { recursive: true, force: true });
});

check('git add failure (bogus path) -> exit 1', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'README.md', 'root\n');
  commitAll(dir, 'init');

  const r = run(dir, ['--path', '--not-a-real-path-flag-injection', '-m', 'x']);
  // whatever path string is passed, `git add` on a nonexistent path with no matching pathspec fails.
  assert.notStrictEqual(r.status, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

check('missing -m -> usage error, exit 1', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, ['--path', 'README.md']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /usage/);
  fs.rmSync(dir, { recursive: true, force: true });
});

check('missing --path -> usage error, exit 1', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, ['-m', 'subject only']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /usage/);
  fs.rmSync(dir, { recursive: true, force: true });
});

check('--root: git operations run against root, not caller cwd', () => {
  const root = mkwork();
  initGit(root);
  writeFile(root, 'specs/y/SPEC.md', 'v1\n');
  commitAll(root, 'init');
  writeFile(root, 'specs/y/SPEC.md', 'v2\n');
  const caller = mkwork(); // NOT a git repo — proves --root, not caller cwd, is used

  const r = run(caller, ['--root', root, '--path', 'specs/y/SPEC.md', '-m', 'docs(y): pipeline artifacts']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(headSubject(root), 'docs(y): pipeline artifacts');
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(caller, { recursive: true, force: true });
});

check('--root: glob --path expands relative to root, not caller cwd', () => {
  const root = mkwork();
  initGit(root);
  writeFile(root, 'specs/z/SPEC.md', 'v1\n');
  writeFile(root, 'specs/z/PLAN.md', 'v1\n');
  commitAll(root, 'init');
  writeFile(root, 'specs/z/SPEC.md', 'v2\n');
  writeFile(root, 'specs/z/PLAN.md', 'v2\n');
  const caller = mkwork(); // no specs/ dir here at all — a shell-expanded glob here would find nothing

  const r = run(caller, ['--root', root, '--path', 'specs/z/*.md', '-m', 'docs(z): pipeline artifacts']);
  assert.strictEqual(r.status, 0, r.stderr);
  const changed = execFileSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: root, encoding: 'utf8' })
    .trim().split('\n').sort();
  assert.deepStrictEqual(changed, ['specs/z/PLAN.md', 'specs/z/SPEC.md']);
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(caller, { recursive: true, force: true });
});

check('--root: nothing staged -> exit 0, no commit (root-scoped)', () => {
  const root = mkwork();
  initGit(root);
  writeFile(root, 'specs/x/SPEC.md', 'v1\n');
  commitAll(root, 'init');
  const before = headSha(root);
  const caller = mkwork();

  const r = run(caller, ['--root', root, '--path', 'specs/x/SPEC.md', '-m', 'docs(x): pipeline artifacts']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(headSha(root), before, 'HEAD must not move — nothing was staged');
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(caller, { recursive: true, force: true });
});

check('--root: glob with zero matches falls through to git (pathspec error) -> exit 1', () => {
  const root = mkwork();
  initGit(root);
  writeFile(root, 'README.md', 'root\n');
  commitAll(root, 'init');
  const caller = mkwork();

  const r = run(caller, ['--root', root, '--path', 'specs/nope/*.md', '-m', 'x']);
  assert.notStrictEqual(r.status, 0);
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(caller, { recursive: true, force: true });
});

// === Dirty-index rows (BLOCKER 3): a foreign staged file must never ride the pathspec'd commit,
// and the scoped no-op check must still exit 0/commit-nothing when only the foreign file is
// staged — the layer the old suite never set up. ===

function stagedFiles(dir) {
  return execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: dir, encoding: 'utf8' })
    .trim().split('\n').filter(Boolean).sort();
}

check('dirty index: a foreign staged file is NOT committed and stays staged after', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'specs/f/SPEC.md', 'v1\n');
  writeFile(dir, 'unrelated.txt', 'v1\n');
  commitAll(dir, 'init');
  writeFile(dir, 'specs/f/SPEC.md', 'v2\n'); // our path, not yet staged
  writeFile(dir, 'unrelated.txt', 'v2 — the user\'s own in-flight staged edit\n');
  execFileSync('git', ['add', 'unrelated.txt'], { cwd: dir }); // foreign file staged BEFORE this script runs

  const r = run(dir, ['--path', 'specs/f/SPEC.md', '-m', 'docs(f): pipeline artifacts']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(headSubject(dir), 'docs(f): pipeline artifacts');
  const changed = execFileSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: dir, encoding: 'utf8' })
    .trim().split('\n');
  assert.deepStrictEqual(changed, ['specs/f/SPEC.md'], 'the commit must contain ONLY the requested path');
  assert.deepStrictEqual(stagedFiles(dir), ['unrelated.txt'], 'the foreign file must remain staged after the commit');
  assert.strictEqual(
    fs.readFileSync(join(dir, 'unrelated.txt'), 'utf8'),
    "v2 — the user's own in-flight staged edit\n",
    'the foreign file\'s staged content must be untouched'
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

check('dirty index: nothing relevant staged (only a foreign file staged) -> exit 0, no commit, foreign file stays staged', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'specs/g/SPEC.md', 'v1\n');
  writeFile(dir, 'unrelated.txt', 'v1\n');
  commitAll(dir, 'init');
  const before = headSha(dir);
  // specs/g/SPEC.md has NO changes at all — only the foreign file is staged
  writeFile(dir, 'unrelated.txt', 'v2\n');
  execFileSync('git', ['add', 'unrelated.txt'], { cwd: dir });

  const r = run(dir, ['--path', 'specs/g/SPEC.md', '-m', 'docs(g): pipeline artifacts']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(headSha(dir), before, 'HEAD must not move — nothing relevant was staged');
  assert.deepStrictEqual(stagedFiles(dir), ['unrelated.txt'], 'the foreign file must remain staged (untouched, uncommitted)');
  fs.rmSync(dir, { recursive: true, force: true });
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
