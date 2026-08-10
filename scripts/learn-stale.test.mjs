#!/usr/bin/env node
// Dogfood for learn-stale.mjs — assert-based, no framework. Every case isolated in its own
// os.tmpdir() scratch git repo so it NEVER touches the real repo. One FAIL fixture per staleness
// rule 1-3/5 (learn-stale.mjs's own numbered list: no-stamp-parse, unknown-sha, drift), the
// rule-4/6 PASS states (drift outside scope, no stamped docs), the foreign-doc-exemption PASS,
// the self-scope PASS (proves the docs/learn+.devloop/CONSTITUTION.md exclusion), and an all-fresh
// PASS. commit.gpgsign is disabled per scratch repo — the ambient global gpg config in this dev
// environment otherwise hangs/fails every commit.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { learnStale } from './learn-stale.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'learn-stale.mjs');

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
  return fs.mkdtempSync(join(tmpdir(), 'learnstale-'));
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

function headSha(dir) {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
}

function stamp(sha, scope) {
  return `<!-- devloop-learn: sha=${sha} scope=${scope} -->\n`;
}

function findDoc(result, file) {
  return result.docs.find((d) => d.file === file);
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---- Rule 1: stamp present but unparseable -> stale (no-stamp-parse) ----

check('rule 1: bad sha (not 40 hex) in stamp -> stale(no-stamp-parse)', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'README.md', 'hello\n');
    commitAll(work, 'init');
    writeFile(work, 'docs/learn/OVERVIEW.md', stamp('deadbeef', 'src/'));
    commitAll(work, 'add bad-sha doc');
    const r = learnStale(work);
    const d = findDoc(r, 'docs/learn/OVERVIEW.md');
    assert.ok(d, 'doc should be present in docs[]');
    assert.strictEqual(d.status, 'stale');
    assert.strictEqual(d.reason, 'no-stamp-parse');
    assert.ok(d.evidence, 'evidence must be non-null');
  } finally {
    cleanup(work);
  }
});

check('rule 1: empty scope in stamp -> stale(no-stamp-parse)', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'README.md', 'hello\n');
    commitAll(work, 'init');
    const sha = headSha(work);
    writeFile(work, 'docs/learn/OVERVIEW.md', stamp(sha, ''));
    commitAll(work, 'add empty-scope doc');
    const r = learnStale(work);
    const d = findDoc(r, 'docs/learn/OVERVIEW.md');
    assert.strictEqual(d.status, 'stale');
    assert.strictEqual(d.reason, 'no-stamp-parse');
  } finally {
    cleanup(work);
  }
});

// ---- Rule 2: stamp sha unknown to the repo -> stale (unknown-sha), not a crash ----

check('rule 2: sha not present in repo history -> stale(unknown-sha), no crash', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'README.md', 'hello\n');
    commitAll(work, 'init');
    const fakeSha = 'a'.repeat(40);
    writeFile(work, 'docs/learn/OVERVIEW.md', stamp(fakeSha, 'src/'));
    commitAll(work, 'add unknown-sha doc');
    const r = learnStale(work);
    const d = findDoc(r, 'docs/learn/OVERVIEW.md');
    assert.strictEqual(d.status, 'stale');
    assert.strictEqual(d.reason, 'unknown-sha');
    assert.ok(d.evidence.includes(fakeSha));
  } finally {
    cleanup(work);
  }
});

// ---- Rule 3: drift intersecting a scope prefix, nested path proves prefix semantics ----

check('rule 3: drift under a nested path within scope prefix -> stale(drift)', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'src/existing.js', 'module.exports = 1;\n');
    commitAll(work, 'init');
    const sha0 = headSha(work);
    writeFile(work, 'docs/learn/OVERVIEW.md', stamp(sha0, 'src/'));
    writeFile(work, 'src/deep/dir/file.js', 'module.exports = 2;\n');
    commitAll(work, 'add doc + nested src change');
    const r = learnStale(work);
    const d = findDoc(r, 'docs/learn/OVERVIEW.md');
    assert.strictEqual(d.status, 'stale');
    assert.strictEqual(d.reason, 'drift');
    assert.ok(
      d.evidence.includes('src/deep/dir/file.js'),
      `evidence should cite the nested drifted path, got: ${d.evidence}`
    );
  } finally {
    cleanup(work);
  }
});

// ---- Rule 4: drift only outside every scope prefix -> fresh (PASS) ----

check('rule 4: drift outside every scope prefix -> fresh', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'src/existing.js', 'module.exports = 1;\n');
    commitAll(work, 'init');
    const sha0 = headSha(work);
    writeFile(work, 'docs/learn/OVERVIEW.md', stamp(sha0, 'src/'));
    writeFile(work, 'other/file.js', 'module.exports = 3;\n');
    commitAll(work, 'add doc + out-of-scope change');
    const r = learnStale(work);
    const d = findDoc(r, 'docs/learn/OVERVIEW.md');
    assert.strictEqual(d.status, 'fresh');
    assert.strictEqual(d.reason, null);
    assert.strictEqual(d.evidence, null);
  } finally {
    cleanup(work);
  }
});

// ---- Rule 5: dirty working tree -> stale (uncommitted), even when stamp sha === HEAD ----

check('rule 5: uncommitted doc whose stamp sha equals HEAD -> stale(uncommitted)', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'src/existing.js', 'module.exports = 1;\n');
    commitAll(work, 'init');
    const sha0 = headSha(work); // HEAD will stay sha0 — doc is never committed
    writeFile(work, 'docs/learn/OVERVIEW.md', stamp(sha0, 'src/'));
    const r = learnStale(work);
    assert.strictEqual(headSha(work), sha0, 'HEAD must not have moved (doc left uncommitted)');
    const d = findDoc(r, 'docs/learn/OVERVIEW.md');
    assert.strictEqual(d.status, 'stale');
    assert.strictEqual(
      d.reason,
      'uncommitted',
      'must read stale even though its own stamp sha equals current HEAD'
    );
  } finally {
    cleanup(work);
  }
});

// ---- Ordering: dirty working tree wins over an unparseable stamp (rule 5 before rule 1) ----

check('ordering: dirty doc with unparseable stamp -> stale(uncommitted), not no-stamp-parse', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'README.md', 'hello\n');
    commitAll(work, 'init');
    // token present (so not foreign) but sha is not 40 hex -> parseStamp() returns null.
    // Left uncommitted so the working tree is dirty for this file.
    writeFile(work, 'docs/learn/OVERVIEW.md', stamp('deadbeef', 'src/'));
    const r = learnStale(work);
    const d = findDoc(r, 'docs/learn/OVERVIEW.md');
    assert.ok(d, 'doc should be present in docs[]');
    assert.strictEqual(d.status, 'stale');
    assert.strictEqual(
      d.reason,
      'uncommitted',
      'dirty must win over the unparseable-stamp check, never no-stamp-parse'
    );
  } finally {
    cleanup(work);
  }
});

// ---- Rule 6: no stamped docs -> the clean empty state ----

check('rule 6a: absent docs/learn dir -> empty docs[]/foreign[]', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'README.md', 'hello\n');
    commitAll(work, 'init');
    const r = learnStale(work);
    assert.deepStrictEqual(r, { docs: [], foreign: [] });
  } finally {
    cleanup(work);
  }
});

check('rule 6b: empty docs/learn dir -> empty docs[]/foreign[]', () => {
  const work = mkwork();
  try {
    initGit(work); // no commits needed — the empty-dir branch never touches git
    fs.mkdirSync(join(work, 'docs', 'learn'), { recursive: true });
    const r = learnStale(work);
    assert.deepStrictEqual(r, { docs: [], foreign: [] });
  } finally {
    cleanup(work);
  }
});

check('rule 6c: docs/learn contains only unstamped (foreign) files -> empty docs[]', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'docs/learn/NOTES.md', '# just some notes, no stamp\n');
    commitAll(work, 'init');
    const r = learnStale(work);
    assert.deepStrictEqual(r.docs, []);
    assert.deepStrictEqual(r.foreign, ['docs/learn/NOTES.md']);
  } finally {
    cleanup(work);
  }
});

check('rule 6d: line 1 MENTIONS devloop-learn but does not open with the stamp -> foreign', () => {
  const work = mkwork();
  try {
    initGit(work);
    // A repo-authored doc that merely talks about the stamp. An includes()-based ownership test claims
    // it and queues it for a wholesale learner rewrite — a never-clobber violation.
    writeFile(work, 'docs/learn/NOTES.md', '# how our devloop-learn stamps work\n\nprose\n');
    commitAll(work, 'init');
    const r = learnStale(work);
    assert.deepStrictEqual(r.docs, []);
    assert.deepStrictEqual(r.foreign, ['docs/learn/NOTES.md']);
  } finally {
    cleanup(work);
  }
});

// ---- Unreadable entries: foreign (never-touch direction), never a crash ----

check('unreadable: a DIRECTORY named *.md under docs/learn -> foreign, no crash', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'README.md', 'hello\n');
    commitAll(work, 'init');
    fs.mkdirSync(join(work, 'docs', 'learn', 'BUNDLE.md'), { recursive: true });
    const r = learnStale(work); // readFirstLine throws EISDIR here — must not escape
    assert.deepStrictEqual(r.docs, []);
    assert.deepStrictEqual(r.foreign, ['docs/learn/BUNDLE.md']);
  } finally {
    cleanup(work);
  }
});

check('unreadable: a DANGLING SYMLINK named *.md -> foreign, no crash', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'README.md', 'hello\n');
    commitAll(work, 'init');
    fs.mkdirSync(join(work, 'docs', 'learn'), { recursive: true });
    fs.symlinkSync('./nowhere.md', join(work, 'docs', 'learn', 'LINK.md'));
    const r = learnStale(work); // readFirstLine throws ENOENT here — must not escape
    assert.deepStrictEqual(r.docs, []);
    assert.deepStrictEqual(r.foreign, ['docs/learn/LINK.md']);
  } finally {
    cleanup(work);
  }
});

check('CLI: unreadable entry -> exit 0, "foreign <file>" printed (no stack trace)', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'README.md', 'hello\n');
    commitAll(work, 'init');
    fs.mkdirSync(join(work, 'docs', 'learn', 'BUNDLE.md'), { recursive: true });
    const r = spawnSync('node', [SCRIPT, work], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `expected exit 0, got ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.ok(r.stdout.includes('foreign docs/learn/BUNDLE.md'), `got: ${r.stdout}`);
    assert.strictEqual(r.stderr.trim(), '', `expected no stack trace, got:\n${r.stderr}`);
  } finally {
    cleanup(work);
  }
});

// ---- Rule 7: foreign file exemption, even amid unrelated drift ----

check('rule 7: foreign file + drift everywhere -> still no staleness, foreign listed', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'src/a.js', '1\n');
    commitAll(work, 'init');
    writeFile(work, 'src/a.js', '2\n');
    writeFile(work, 'src/b.js', '3\n');
    writeFile(work, 'docs/learn/OVERVIEW.md', '# a repo-authored overview — unstamped, foreign to devloop\n');
    commitAll(work, 'lots of drift + foreign doc');
    const r = learnStale(work);
    assert.deepStrictEqual(r.docs, []);
    assert.deepStrictEqual(r.foreign, ['docs/learn/OVERVIEW.md']);
  } finally {
    cleanup(work);
  }
});

// ---- Self-scope PASS: proves the docs/learn + .devloop/CONSTITUTION.md exclusion ----

check('self-scope: scope=docs/ .devloop/ with only docs/learn+.devloop/CONSTITUTION.md commits since sha -> fresh', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'src/existing.js', '1\n');
    commitAll(work, 'init');
    const sha0 = headSha(work);
    // scope 'docs/' startsWith-matches docs/learn/... and '.devloop/' matches the CONSTITUTION —
    // without BOTH exclusions this would self-stale (the .devloop/ prefix makes the second one
    // load-bearing: a wrong exact-equality string reads the constitution write as in-scope drift).
    writeFile(work, 'docs/learn/OVERVIEW.md', stamp(sha0, 'docs/ .devloop/'));
    writeFile(work, 'docs/learn/OTHER.md', stamp(sha0, 'docs/ .devloop/'));
    writeFile(work, '.devloop/CONSTITUTION.md', '# principles\n');
    commitAll(work, 'chore(learn): first pass');
    const r = learnStale(work);
    const d = findDoc(r, 'docs/learn/OVERVIEW.md');
    assert.strictEqual(d.status, 'fresh', 'the exclusions must keep this fresh despite scope=docs/ .devloop/');
    assert.strictEqual(d.reason, null);
  } finally {
    cleanup(work);
  }
});

// ---- All-fresh PASS: committed doc, no relevant drift at all ----

check('all-fresh: committed doc, no drift in scope -> fresh', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'src/existing.js', '1\n');
    commitAll(work, 'init');
    const sha0 = headSha(work);
    writeFile(work, 'docs/learn/OVERVIEW.md', stamp(sha0, 'src/'));
    commitAll(work, 'chore(learn): first pass'); // only the doc itself changes — excluded from drift
    const r = learnStale(work);
    const d = findDoc(r, 'docs/learn/OVERVIEW.md');
    assert.strictEqual(d.status, 'fresh');
    assert.strictEqual(d.reason, null);
    assert.strictEqual(d.evidence, null);
  } finally {
    cleanup(work);
  }
});

// ---- CLI exit codes + print format (exit-by-outcome contract) ----

check('CLI: all-fresh repo -> exit 0, "fresh <file>" printed', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'src/existing.js', '1\n');
    commitAll(work, 'init');
    const sha0 = headSha(work);
    writeFile(work, 'docs/learn/OVERVIEW.md', stamp(sha0, 'src/'));
    commitAll(work, 'chore(learn): first pass');
    const r = spawnSync('node', [SCRIPT, work], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `expected exit 0, got ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.ok(r.stdout.includes('fresh docs/learn/OVERVIEW.md'), `got: ${r.stdout}`);
  } finally {
    cleanup(work);
  }
});

check('CLI: stale drift repo -> exit 1, "stale(drift) <file> — <evidence>" printed', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'src/existing.js', '1\n');
    commitAll(work, 'init');
    const sha0 = headSha(work);
    writeFile(work, 'docs/learn/OVERVIEW.md', stamp(sha0, 'src/'));
    writeFile(work, 'src/deep/dir/file.js', '2\n');
    commitAll(work, 'add doc + nested src change');
    const r = spawnSync('node', [SCRIPT, work], { encoding: 'utf8' });
    assert.strictEqual(r.status, 1, `expected exit 1, got ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.ok(
      r.stdout.includes('stale(drift) docs/learn/OVERVIEW.md — '),
      `got: ${r.stdout}`
    );
  } finally {
    cleanup(work);
  }
});

check('CLI: absent docs/learn dir (default cwd = process.cwd() arg omitted works too) -> exit 0', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'README.md', 'hello\n');
    commitAll(work, 'init');
    const r = spawnSync('node', [SCRIPT, work], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `expected exit 0, got ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.strictEqual(r.stdout.trim(), '');
  } finally {
    cleanup(work);
  }
});

check('CLI: foreign file only -> exit 0, "foreign <file>" printed informationally', () => {
  const work = mkwork();
  try {
    initGit(work);
    writeFile(work, 'docs/learn/NOTES.md', '# no stamp\n');
    commitAll(work, 'init');
    const r = spawnSync('node', [SCRIPT, work], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `expected exit 0, got ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.ok(r.stdout.includes('foreign docs/learn/NOTES.md'), `got: ${r.stdout}`);
  } finally {
    cleanup(work);
  }
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
