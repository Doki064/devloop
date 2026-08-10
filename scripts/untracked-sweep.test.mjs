#!/usr/bin/env node
// Dogfood for untracked-sweep.mjs — assert-based, no framework. Real git repo fixtures under
// os.tmpdir() so it NEVER touches the real repo. commit.gpgsign disabled per scratch repo (mirrors
// learn-stale.test.mjs) — the ambient global gpg config in this dev environment otherwise hangs/fails
// every commit.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'untracked-sweep.mjs');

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
  return fs.mkdtempSync(join(tmpdir(), 'untrackedsweep-'));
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

function run(cwd, args) {
  return spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8' });
}

check('deletes an untracked file under the given dir, exit 0', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'README.md', 'root\n');
  commitAll(dir, 'init');
  const p = writeFile(dir, 'docs/learn/new.md', 'fresh\n');

  const r = run(dir, ['docs/learn']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(p));
  fs.rmSync(dir, { recursive: true, force: true });
});

check('an untracked file with a space in its name is deleted (git quotes it in porcelain text mode)', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'README.md', 'root\n');
  commitAll(dir, 'init');
  const p = writeFile(dir, 'docs/learn/new file.md', 'fresh\n');

  const r = run(dir, ['docs/learn']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(p), 'a spaced filename must not be silently skipped');
  fs.rmSync(dir, { recursive: true, force: true });
});

check('a TRACKED file under the dir survives', () => {
  const dir = mkwork();
  initGit(dir);
  const tracked = writeFile(dir, 'docs/learn/tracked.md', 'v1\n');
  commitAll(dir, 'init with tracked doc');

  const r = run(dir, ['docs/learn']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(tracked), 'a git-tracked file must never be swept');
  fs.rmSync(dir, { recursive: true, force: true });
});

check('a MODIFIED-but-tracked file survives (git status shows it as M, not ??)', () => {
  const dir = mkwork();
  initGit(dir);
  const tracked = writeFile(dir, 'docs/learn/tracked2.md', 'v1\n');
  commitAll(dir, 'init');
  fs.writeFileSync(tracked, 'v2 — modified\n');

  const r = run(dir, ['docs/learn']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(tracked, 'utf8'), 'v2 — modified\n');
  fs.rmSync(dir, { recursive: true, force: true });
});

check('untracked files OUTSIDE the given dir are left alone', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'README.md', 'root\n');
  commitAll(dir, 'init');
  const outside = writeFile(dir, 'other/fresh.md', 'stays\n');
  writeFile(dir, 'docs/learn/inside.md', 'goes\n');

  const r = run(dir, ['docs/learn']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(outside), 'untracked file outside <dir> must survive');
  assert.ok(!fs.existsSync(join(dir, 'docs/learn/inside.md')));
  fs.rmSync(dir, { recursive: true, force: true });
});

check('nothing untracked -> exit 0, no-op', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'docs/learn/tracked3.md', 'v1\n');
  commitAll(dir, 'init');

  const r = run(dir, ['docs/learn']);
  assert.strictEqual(r.status, 0, r.stderr);
  fs.rmSync(dir, { recursive: true, force: true });
});

check('an absolute <dir> is refused, exit 2', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, ['/etc']);
  assert.strictEqual(r.status, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

check('a <dir> with .. segments is refused, exit 2', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, ['../escape']);
  assert.strictEqual(r.status, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

check('git failure (not a repo) -> exit 2', () => {
  const dir = mkwork(); // no `git init`
  const r = run(dir, ['docs/learn']);
  assert.strictEqual(r.status, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

check('missing arguments -> exit 2', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, []);
  assert.strictEqual(r.status, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
