#!/usr/bin/env node
// Dogfood for remove-line.mjs — assert-based, no framework. Every case isolated in its own
// os.tmpdir() dir so it NEVER touches the real repo. Covers learn:85's CONSTITUTION.md line removal
// use case (an HTML-comment content match).
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'remove-line.mjs');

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

const work = fs.mkdtempSync(join(tmpdir(), 'removeline-'));
function write(name, content) {
  const p = join(work, name);
  fs.writeFileSync(p, content);
  return p;
}

function run(args) {
  return spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
}

check('removes the exact-match line, keeps everything else in order', () => {
  const p = write('CONSTITUTION.md', '# Constitution\n\n<!-- brownfield LEARN pass + code-graph enrich this from the existing repo -->\n\nPrinciples: TBD\n');
  const r = run([p, '<!-- brownfield LEARN pass + code-graph enrich this from the existing repo -->']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(
    fs.readFileSync(p, 'utf8'),
    '# Constitution\n\n\nPrinciples: TBD\n',
  );
});

check('removes EVERY occurrence, not just the first', () => {
  const p = write('dup.md', 'keep\nDROP ME\nmiddle\nDROP ME\nkeep2\n');
  const r = run([p, 'DROP ME']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(p, 'utf8'), 'keep\nmiddle\nkeep2\n');
});

check('trims trailing whitespace before comparing (matches a line with trailing spaces)', () => {
  const p = write('trail.md', 'a\nDROP ME   \nb\n');
  const r = run([p, 'DROP ME']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(p, 'utf8'), 'a\nb\n');
});

check('does NOT match a substring / partial line (exact match only)', () => {
  const p = write('partial.md', 'DROP ME plus extra text\nother\n');
  const r = run([p, 'DROP ME']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(p, 'utf8'), 'DROP ME plus extra text\nother\n');
});

check('no match -> file unchanged, exit 0', () => {
  const p = write('nomatch.md', 'a\nb\nc\n');
  const before = fs.readFileSync(p, 'utf8');
  const r = run([p, 'not present anywhere']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(p, 'utf8'), before);
});

check('missing file -> exit 2', () => {
  const r = run([join(work, 'does-not-exist.md'), 'x']);
  assert.strictEqual(r.status, 2);
});

check('missing arguments -> exit 2', () => {
  const r = run([join(work, 'nomatch.md')]);
  assert.strictEqual(r.status, 2);
});

fs.rmSync(work, { recursive: true, force: true });

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
