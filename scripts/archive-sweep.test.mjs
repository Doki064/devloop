#!/usr/bin/env node
// Dogfood for archive-sweep.mjs — assert-based, no framework. Real git repo fixtures under
// os.tmpdir() so it NEVER touches the real repo. commit.gpgsign disabled per scratch repo. Mirrors
// ship's fenced sweep block (skills/ship/SKILL.md:214-231).
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'archive-sweep.mjs');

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
  return fs.mkdtempSync(join(tmpdir(), 'archivesweep-'));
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
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-q', '-m', msg], { cwd: dir });
}

function run(cwd, args) {
  return spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8' });
}

function archiveDest(dir, slug) {
  const base = join(dir, '.devloop', 'archive', slug);
  const kids = fs.readdirSync(base);
  assert.strictEqual(kids.length, 1, `expected exactly one timestamp dir under ${base}, got ${kids.length}`);
  return join(base, kids[0]);
}

check('full mode: moves untracked docs + .done markers + dot-markers, prints skip count 0', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'README.md', 'root\n');
  commitAll(dir, 'init');

  writeFile(dir, 'specs/slug1/INTENT.md', 'intent\n');
  writeFile(dir, 'specs/slug1/PLAN.md', 'plan\n');
  writeFile(dir, '.devloop/state/slug1/discuss.done', 'x\n');
  writeFile(dir, '.devloop/state/slug1/spec.done', 'x\n');
  writeFile(dir, '.devloop/state/slug1.base', 'sha\n');

  const r = run(dir, ['slug1']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), '0');

  const dest = archiveDest(dir, 'slug1');
  assert.ok(fs.existsSync(join(dest, 'INTENT.md')));
  assert.ok(fs.existsSync(join(dest, 'PLAN.md')));
  assert.ok(fs.existsSync(join(dest, 'discuss.done')));
  assert.ok(fs.existsSync(join(dest, 'spec.done')));
  assert.ok(fs.existsSync(join(dest, 'slug1.base')));
  assert.ok(!fs.existsSync(join(dir, 'specs/slug1/INTENT.md')), 'source must be gone (moved, not copied)');
});

check('--keep-docs: skips the docs loop, still moves the marker lists', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'README.md', 'root\n');
  commitAll(dir, 'init');

  writeFile(dir, 'specs/slug2/INTENT.md', 'intent\n');
  writeFile(dir, '.devloop/state/slug2/discuss.done', 'x\n');
  writeFile(dir, '.devloop/state/slug2.plan-replan', 'x\n');

  const r = run(dir, ['slug2', '--keep-docs']);
  assert.strictEqual(r.status, 0, r.stderr);

  const dest = archiveDest(dir, 'slug2');
  assert.ok(fs.existsSync(join(dir, 'specs/slug2/INTENT.md')), 'docs loop must be skipped — INTENT.md stays put');
  assert.ok(!fs.existsSync(join(dest, 'INTENT.md')));
  assert.ok(fs.existsSync(join(dest, 'discuss.done')), 'marker loops still run under --keep-docs');
  assert.ok(fs.existsSync(join(dest, 'slug2.plan-replan')));
});

check('HARD INVARIANT: a git-tracked file is never moved, and the skip is counted + printed', () => {
  // SPEC.md is deliberately NOT in the docs loop (ship:216 names INTENT/RESEARCH/PLAN/VERIFY/REVIEW/
  // ASSUMPTIONS/PROGRESS.md only — SPEC.md reaches git history via commit-if-staged, never archived).
  // Use INTENT.md, a real docs-loop member, as the tracked fixture.
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'README.md', 'root\n');
  writeFile(dir, 'specs/slug3/INTENT.md', 'tracked intent\n');
  commitAll(dir, 'init with a tracked INTENT.md'); // INTENT.md committed -> tracked
  writeFile(dir, 'specs/slug3/PLAN.md', 'untracked plan\n'); // PLAN.md never committed -> untracked

  const r = run(dir, ['slug3']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), '1', 'exactly one tracked file (INTENT.md) must be skipped and counted');

  assert.ok(fs.existsSync(join(dir, 'specs/slug3/INTENT.md')), 'tracked INTENT.md must stay in place, never moved');
  const dest = archiveDest(dir, 'slug3');
  assert.ok(!fs.existsSync(join(dest, 'INTENT.md')), 'tracked INTENT.md must not appear in the archive dest');
  assert.ok(fs.existsSync(join(dest, 'PLAN.md')), 'untracked PLAN.md must still be moved');
});

check('missing files are skipped silently — no error, no crash', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'README.md', 'root\n');
  commitAll(dir, 'init');
  // no specs/, no .devloop/state/ content for this slug at all

  const r = run(dir, ['slug4']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), '0');
});

check('empty dest is rmdir-ed at the end (nothing to move at all)', () => {
  const dir = mkwork();
  initGit(dir);
  writeFile(dir, 'README.md', 'root\n');
  commitAll(dir, 'init');

  const r = run(dir, ['slug5']);
  assert.strictEqual(r.status, 0, r.stderr);
  const base = join(dir, '.devloop', 'archive', 'slug5');
  // dest was created then rmdir-ed since nothing landed in it -> the slug dir itself has no timestamp child left (or doesn't exist)
  if (fs.existsSync(base)) {
    assert.strictEqual(fs.readdirSync(base).length, 0, 'the timestamped dest must have been removed when empty');
  }
});

check('missing slug argument -> exit 1', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, []);
  assert.strictEqual(r.status, 1);
});

check('--root: docs read/moved from root repo; markers + dest stay at caller cwd', () => {
  const root = mkwork();
  initGit(root);
  writeFile(root, 'README.md', 'root\n');
  commitAll(root, 'init');
  writeFile(root, 'specs/slug6/INTENT.md', 'intent\n');
  writeFile(root, 'specs/slug6/PLAN.md', 'plan\n');

  const caller = mkwork();
  initGit(caller);
  writeFile(caller, 'README.md', 'root\n');
  commitAll(caller, 'init');
  writeFile(caller, '.devloop/state/slug6/discuss.done', 'x\n');
  writeFile(caller, '.devloop/state/slug6.base', 'sha\n');

  const r = run(caller, ['slug6', '--root', root]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), '0');

  const dest = archiveDest(caller, 'slug6');
  assert.ok(fs.existsSync(join(dest, 'INTENT.md')), 'docs must be swept from ROOT');
  assert.ok(fs.existsSync(join(dest, 'PLAN.md')));
  assert.ok(fs.existsSync(join(dest, 'discuss.done')), 'markers still swept from CALLER cwd');
  assert.ok(fs.existsSync(join(dest, 'slug6.base')));
  assert.ok(!fs.existsSync(join(root, 'specs/slug6/INTENT.md')), 'source in root must be gone (moved, not copied)');
});

check('--root: tracked-file protection checks the ROOT repo view for docs', () => {
  const root = mkwork();
  initGit(root);
  writeFile(root, 'README.md', 'root\n');
  writeFile(root, 'specs/slug7/INTENT.md', 'tracked in root\n');
  commitAll(root, 'init with tracked INTENT.md'); // tracked in ROOT
  writeFile(root, 'specs/slug7/PLAN.md', 'untracked plan\n');

  const caller = mkwork();
  initGit(caller);
  writeFile(caller, 'README.md', 'root\n');
  commitAll(caller, 'init'); // caller has no specs/slug7 at all — proves the check runs against ROOT

  const r = run(caller, ['slug7', '--root', root]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), '1', 'INTENT.md tracked in ROOT must be skipped and counted');

  assert.ok(fs.existsSync(join(root, 'specs/slug7/INTENT.md')), 'tracked INTENT.md stays in root, never moved');
  const dest = archiveDest(caller, 'slug7');
  assert.ok(!fs.existsSync(join(dest, 'INTENT.md')));
  assert.ok(fs.existsSync(join(dest, 'PLAN.md')), 'untracked PLAN.md still moved from root');
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
