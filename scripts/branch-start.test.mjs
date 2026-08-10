#!/usr/bin/env node
// Dogfood for branch-start.mjs — assert-based, no framework. Real git repo fixtures under
// os.tmpdir() so it NEVER touches the real repo. commit.gpgsign disabled per scratch repo. Mirrors
// drive:320,334's `git switch <slug> 2>/dev/null || { mkdir -p .devloop/state && git rev-parse HEAD >
// .devloop/state/<slug>.base && git switch -c <slug>; }`.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'branch-start.mjs');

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
  return fs.mkdtempSync(join(tmpdir(), 'branchstart-'));
}

function initGit(dir) {
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: dir });
}

function commitAll(dir, msg) {
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', msg], { cwd: dir });
}

function headSha(dir) {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
}

function currentBranch(dir) {
  return execFileSync('git', ['branch', '--show-current'], { cwd: dir, encoding: 'utf8' }).trim();
}

function run(cwd, args) {
  return spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8' });
}

check('create path: branch does not exist -> created, .base written with the pre-switch HEAD', () => {
  const dir = mkwork();
  initGit(dir);
  fs.writeFileSync(join(dir, 'README.md'), 'root\n');
  commitAll(dir, 'init');
  const preSwitchHead = headSha(dir);

  const r = run(dir, ['my-feature']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(currentBranch(dir), 'my-feature');
  const basePath = join(dir, '.devloop/state/my-feature.base');
  assert.ok(fs.existsSync(basePath), '.base must be written on the create path');
  // mutation-verify: assert the VALUE, not just presence.
  assert.strictEqual(fs.readFileSync(basePath, 'utf8').trim(), preSwitchHead);
});

check('reuse path: branch already exists -> switched to, NO .base written', () => {
  const dir = mkwork();
  initGit(dir);
  fs.writeFileSync(join(dir, 'README.md'), 'root\n');
  commitAll(dir, 'init');
  execFileSync('git', ['switch', '-c', 'existing-feature'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['switch', '-'], { cwd: dir, stdio: 'ignore' }); // back to default, existing-feature still exists

  const r = run(dir, ['existing-feature']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(currentBranch(dir), 'existing-feature');
  const basePath = join(dir, '.devloop/state/existing-feature.base');
  assert.ok(!fs.existsSync(basePath), '.base must NOT be written on the reuse path');
});

check('resuming the SAME feature twice (create, then reuse) writes .base only once', () => {
  const dir = mkwork();
  initGit(dir);
  fs.writeFileSync(join(dir, 'README.md'), 'root\n');
  commitAll(dir, 'init');

  const r1 = run(dir, ['repeat-feature']);
  assert.strictEqual(r1.status, 0, r1.stderr);
  const basePath = join(dir, '.devloop/state/repeat-feature.base');
  const firstBaseContent = fs.readFileSync(basePath, 'utf8');

  execFileSync('git', ['switch', '-'], { cwd: dir, stdio: 'ignore' }); // simulate leaving and coming back
  const r2 = run(dir, ['repeat-feature']); // reuse path this time
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.strictEqual(fs.readFileSync(basePath, 'utf8'), firstBaseContent, '.base must not be rewritten on reuse');
});

check('missing branch argument -> exit 1', () => {
  const dir = mkwork();
  initGit(dir);
  const r = run(dir, []);
  assert.strictEqual(r.status, 1);
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
