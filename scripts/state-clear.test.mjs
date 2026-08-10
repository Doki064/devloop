#!/usr/bin/env node
// Dogfood for state-clear.mjs — assert-based, no framework. Every case isolated in its own
// os.tmpdir() dir so it NEVER touches the real repo. Owns its own expected literals.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'state-clear.mjs');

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

function work() {
  return fs.mkdtempSync(join(tmpdir(), 'stateclear-'));
}

function run(cwd, args) {
  return spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8' });
}

function writeMarker(cwd, rel) {
  const p = join(cwd, rel);
  fs.mkdirSync(dirname(p), { recursive: true });
  fs.writeFileSync(p, 'x');
  return p;
}

check('deletes a single present target, exit 0', () => {
  const cwd = work();
  const p = writeMarker(cwd, '.devloop/state/a.done');
  const r = run(cwd, ['.devloop/state/a.done']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(p));
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('missing target is fine (rm -f semantics), exit 0', () => {
  const cwd = work();
  const r = run(cwd, ['.devloop/state/never-existed.done']);
  assert.strictEqual(r.status, 0, r.stderr);
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('variadic: deletes every present target in one call', () => {
  const cwd = work();
  const a = writeMarker(cwd, '.devloop/state/slug/discuss.done');
  const b = writeMarker(cwd, '.devloop/state/slug/research.done');
  const c = writeMarker(cwd, '.devloop/state/slug.heal-replan');
  const r = run(cwd, [
    '.devloop/state/slug/discuss.done',
    '.devloop/state/slug/research.done',
    '.devloop/state/slug.heal-replan',
  ]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(a) && !fs.existsSync(b) && !fs.existsSync(c));
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('atomic refusal: one bad path in a list of three -> NOTHING deleted, exit 1', () => {
  const cwd = work();
  const a = writeMarker(cwd, '.devloop/state/keep1.done');
  const b = writeMarker(cwd, '.devloop/state/keep2.done');
  const outside = join(cwd, 'specs/my-slug/SPEC.md');
  fs.mkdirSync(dirname(outside), { recursive: true });
  fs.writeFileSync(outside, 'y');

  const r = run(cwd, ['.devloop/state/keep1.done', 'specs/my-slug/SPEC.md', '.devloop/state/keep2.done']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /outside \.devloop\/state\//);
  // NOTHING deleted, including the two valid targets that came before/after the bad one.
  assert.ok(fs.existsSync(a), 'valid target before the bad one must survive the atomic refusal');
  assert.ok(fs.existsSync(b), 'valid target after the bad one must survive the atomic refusal');
  assert.ok(fs.existsSync(outside));
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('no arguments -> usage error, exit 1', () => {
  const cwd = work();
  const r = run(cwd, []);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /usage/);
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('an absolute path under .devloop/state/ is accepted', () => {
  const cwd = work();
  const p = writeMarker(cwd, '.devloop/state/abs.done');
  const r = run(cwd, [join(cwd, '.devloop/state/abs.done')]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(p));
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('traversal escape refused: .devloop/state/../../etc/x prefix-matches but must not resolve outside the fence', () => {
  const cwd = work();
  // A real file at the escape target, one level above cwd — if the traversal slipped through, it
  // would be deleted; asserting it survives proves the refusal, not just the exit code.
  const escapeTarget = join(cwd, '..', 'etc', 'x');
  fs.mkdirSync(dirname(escapeTarget), { recursive: true });
  fs.writeFileSync(escapeTarget, 'must-survive');
  const r = run(cwd, ['.devloop/state/../../etc/x']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /outside \.devloop\/state\//);
  assert.ok(fs.existsSync(escapeTarget), 'traversal target must survive the refusal');
  fs.rmSync(dirname(escapeTarget), { recursive: true, force: true });
  fs.rmSync(cwd, { recursive: true, force: true });
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
