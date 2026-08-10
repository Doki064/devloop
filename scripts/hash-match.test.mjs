#!/usr/bin/env node
// Dogfood for hash-match.mjs — assert-based, no framework. Every case isolated in its own
// os.tmpdir() dir so it NEVER touches the real repo. Owns its own STAMP_RE/BARE_RE expectations —
// never imports them from the implementation.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'hash-match.mjs');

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

const work = fs.mkdtempSync(join(tmpdir(), 'hashmatch-'));
function write(name, content) {
  const p = join(work, name);
  fs.writeFileSync(p, content);
  return p;
}

function gitHash(p) {
  return execFileSync('git', ['hash-object', p], { encoding: 'utf8' }).trim();
}

function run(args) {
  return spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
}

// ---- stamp mode ----

check('stamp: matches when the artifact= stamp equals the artifact hash', () => {
  const artifact = write('SPEC.md', 'spec body\n');
  const sha = gitHash(artifact);
  const marker = write('spec.done', `artifact=${sha}\n`);
  const r = run(['stamp', marker, artifact]);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('stamp: mismatches when the artifact changed since the stamp', () => {
  const artifact = write('SPEC2.md', 'spec body v1\n');
  const sha = gitHash(artifact);
  const marker = write('spec2.done', `artifact=${sha}\n`);
  fs.writeFileSync(artifact, 'spec body v2 — changed\n'); // artifact drifts after the stamp
  const r = run(['stamp', marker, artifact]);
  assert.strictEqual(r.status, 1);
});

check('stamp: content with no artifact= line at all is unstamped -> exit 3 (not a mismatch)', () => {
  // 'not-a-stamp' has no `artifact=` prefix at all — the unstamped shape, distinct from a present-
  // but-malformed stamp (covered separately below). Was misclassified as exit 1 before the
  // exit-3 split existed; the fixture bytes never changed, only what they correctly mean.
  const artifact = write('SPEC3.md', 'x\n');
  const marker = write('spec3.done', 'not-a-stamp\n');
  const r = run(['stamp', marker, artifact]);
  assert.strictEqual(r.status, 3);
});

check('stamp: a MALFORMED artifact= line (present, invalid sha1) still exits 1, not 3', () => {
  const artifact = write('SPEC3c.md', 'x\n');
  const marker = write('spec3c.done', 'artifact=not-a-sha1\n'); // artifact= present but malformed
  const r = run(['stamp', marker, artifact]);
  assert.strictEqual(r.status, 1);
});

// ---- bare mode ----

check('bare: matches when the marker holds the exact bare sha1', () => {
  const artifact = write('IMPORT.md', 'import body\n');
  const sha = gitHash(artifact);
  const marker = write('x.import-ack', `${sha}\n`);
  const r = run(['bare', marker, artifact]);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('bare: mismatches when the artifact changed since the ack', () => {
  const artifact = write('IMPORT2.md', 'import body v1\n');
  const sha = gitHash(artifact);
  const marker = write('x2.import-ack', `${sha}\n`);
  fs.writeFileSync(artifact, 'import body v2 — changed\n');
  const r = run(['bare', marker, artifact]);
  assert.strictEqual(r.status, 1);
});

check('bare: an artifact=-prefixed marker does NOT satisfy the bare check', () => {
  const artifact = write('IMPORT3.md', 'x\n');
  const sha = gitHash(artifact);
  const marker = write('x3.import-ack', `artifact=${sha}\n`); // prefixed, not bare
  const r = run(['bare', marker, artifact]);
  assert.strictEqual(r.status, 1);
});

// ---- files mode ----

check('files: match on byte-identical files', () => {
  const a = write('a1.txt', 'identical content\n');
  const b = write('b1.txt', 'identical content\n');
  const r = run(['files', a, b]);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('files: mismatch on differing content', () => {
  const a = write('a2.txt', 'content A\n');
  const b = write('b2.txt', 'content B\n');
  const r = run(['files', a, b]);
  assert.strictEqual(r.status, 1);
});

check('files: mismatch on differing length (prefix-identical)', () => {
  const a = write('a3.txt', 'abc');
  const b = write('b3.txt', 'abcdef');
  const r = run(['files', a, b]);
  assert.strictEqual(r.status, 1);
});

// ---- error edges (exit 2) ----

check('stamp: missing marker -> exit 2', () => {
  const artifact = write('SPEC4.md', 'x\n');
  const r = run(['stamp', join(work, 'no-such-marker'), artifact]);
  assert.strictEqual(r.status, 2);
});

check('stamp: missing artifact -> exit 2', () => {
  const marker = write('spec4.done', 'artifact=0000000000000000000000000000000000000000\n');
  const r = run(['stamp', marker, join(work, 'no-such-artifact.md')]);
  assert.strictEqual(r.status, 2);
  assert.ok(!/fatal:/.test(r.stderr), 'the exit code alone reports the error — no git fatal: noise');
});

check('files: missing file -> exit 2', () => {
  const a = write('a4.txt', 'x\n');
  const r = run(['files', a, join(work, 'no-such-file.txt')]);
  assert.strictEqual(r.status, 2);
});

check('unknown mode -> exit 2', () => {
  const r = run(['bogus', 'a', 'b']);
  assert.strictEqual(r.status, 2);
});

check('missing arguments -> exit 2', () => {
  const r = run(['stamp']);
  assert.strictEqual(r.status, 2);
});

fs.rmSync(work, { recursive: true, force: true });

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
