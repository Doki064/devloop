#!/usr/bin/env node
// Dogfood for roadmap-lint.mjs — assert-based, no framework. Every case isolated in its own
// os.tmpdir() dir so it NEVER touches the real repo. One FAIL fixture per byte-checkable rule
// (1-5, skills/init/references/ROADMAP.md schema), plus the header-only and populated-valid PASS states and
// the missing-file / usage-error / exit-code edges (mirrors intent-lint.test.mjs conventions).
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lint } from './roadmap-lint.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'roadmap-lint.mjs');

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
  return fs.mkdtempSync(join(tmpdir(), 'roadmaplint-'));
}

function writeRoadmap(dir, content) {
  const p = join(dir, 'ROADMAP.md');
  fs.writeFileSync(p, content);
  return p;
}

function has(violations, needle) {
  return violations.some((v) => v.includes(needle));
}

const HEADER = '| slug | status | goal | risk | depends | Boundary |';
const SEP = '|------|--------|------|------|---------|----------|';

const HEADER_ONLY = `# Roadmap\n\n${HEADER}\n${SEP}\n`;

const POPULATED_VALID = `# Roadmap

${HEADER}
${SEP}
| auth | active | token-based login | med | [] | auth only; no RBAC |
| billing | shipped | payment processing | high | [auth] | billing only; no invoicing |
`;

// ---- PASS fixtures ----

check('header-only table (no data rows) -> PASS (greenfield scaffold state)', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(work, HEADER_ONLY);
    assert.deepStrictEqual(lint(p), []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

check('populated, valid table (dep resolves, unique slugs, valid status, non-empty Boundary) -> PASS', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(work, POPULATED_VALID);
    assert.deepStrictEqual(lint(p), []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

check('planned row (dep resolves, non-empty Boundary) -> PASS', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(
      work,
      `# Roadmap\n\n${HEADER}\n${SEP}\n| auth | active | token-based login | med | [] | auth only; no RBAC |\n| billing | planned | payment processing | high | [auth] | billing only; no invoicing |\n`
    );
    assert.deepStrictEqual(lint(p), []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ---- Rule 1: header must be exactly the six schema columns ----

check('rule 1: header missing a column (Boundary dropped) -> violation', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(
      work,
      `# Roadmap\n\n| slug | status | goal | risk | depends |\n|------|--------|------|------|---------|\n| auth | active | login | med | [] |\n`
    );
    const v = lint(p);
    assert.ok(has(v, 'table header must be exactly'), `expected header violation, got:\n${v.join('\n')}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

check('rule 1: no table at all -> violation naming "no table found"', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(work, `# Roadmap\n\nNo table here.\n`);
    const v = lint(p);
    assert.ok(has(v, 'no table found'), `expected no-table violation, got:\n${v.join('\n')}`);
    assert.strictEqual(v.length, 1, `expected only the header violation, got:\n${v.join('\n')}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ---- Rule 2: slug uniqueness ----

check('rule 2: duplicate slug -> violation', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(
      work,
      `# Roadmap\n\n${HEADER}\n${SEP}\n| auth | active | login | med | [] | scope a |\n| auth | active | login again | low | [] | scope b |\n`
    );
    const v = lint(p);
    assert.ok(has(v, "duplicate slug 'auth'"), `expected duplicate-slug violation, got:\n${v.join('\n')}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ---- Rule 3: depends resolves to an existing slug ----

check('rule 3: depends references unknown slug -> violation', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(
      work,
      `# Roadmap\n\n${HEADER}\n${SEP}\n| auth | active | login | med | [ghost] | scope |\n`
    );
    const v = lint(p);
    assert.ok(has(v, "unknown slug 'ghost'"), `expected unknown-dependency violation, got:\n${v.join('\n')}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ---- Rule 4: status in {active, planned, shipped} ----

check('rule 4: invalid status -> violation', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(
      work,
      `# Roadmap\n\n${HEADER}\n${SEP}\n| auth | pending | login | med | [] | scope |\n`
    );
    const v = lint(p);
    assert.ok(has(v, "status 'pending' not in"), `expected status violation, got:\n${v.join('\n')}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ---- Rule 5: Boundary non-empty ----

check('rule 5: empty Boundary cell -> violation', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(
      work,
      `# Roadmap\n\n${HEADER}\n${SEP}\n| auth | active | login | med | [] |  |\n`
    );
    const v = lint(p);
    assert.ok(has(v, "Boundary is empty"), `expected empty-Boundary violation, got:\n${v.join('\n')}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ---- Rule 6: exactly six cells per data row ----

check('rule 6: extra cell (stray | inside Boundary text) -> arity violation', () => {
  const work = mkwork();
  try {
    // The positional destructure silently DROPS the 7th cell, so every other rule read clean while
    // readers/renderers saw a truncated Boundary.
    const p = writeRoadmap(
      work,
      `# Roadmap\n\n${HEADER}\n${SEP}\n| auth | active | login | med | [] | auth only | no RBAC |\n`
    );
    const v = lint(p);
    assert.ok(has(v, '7 cells, expected 6'), `expected an arity violation, got:\n${v.join('\n')}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

check('rule 6: short row (five cells) -> arity violation', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(
      work,
      `# Roadmap\n\n${HEADER}\n${SEP}\n| auth | active | login | med | [] |\n`
    );
    const v = lint(p);
    assert.ok(has(v, '5 cells, expected 6'), `expected an arity violation, got:\n${v.join('\n')}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ---- Rule 7: slug cell non-empty ----

check('rule 7: empty slug cell -> violation (row would be unfindable by the status flips)', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(
      work,
      `# Roadmap\n\n${HEADER}\n${SEP}\n|  | active | login | med | [] | auth only; no RBAC |\n`
    );
    const v = lint(p);
    assert.ok(has(v, 'slug cell is empty'), `expected an empty-slug violation, got:\n${v.join('\n')}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ---- Missing file ----

check('missing file -> `missing file` violation (exit-1 class, not a clean pass)', () => {
  const work = mkwork();
  try {
    const p = join(work, 'ROADMAP.md'); // never written
    const v = lint(p);
    assert.strictEqual(v.length, 1);
    assert.ok(v[0].includes('missing file'), `expected "missing file", got:\n${v.join('\n')}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ---- CLI exit codes (real process, mirrors intent-lint's exit-by-outcome contract) ----

check('CLI: missing file -> exit 1 + "missing file" on stdout', () => {
  const work = mkwork();
  try {
    const p = join(work, 'ROADMAP.md'); // never written
    const r = spawnSync('node', [SCRIPT, p], { encoding: 'utf8' });
    assert.strictEqual(r.status, 1, `expected exit 1, got ${r.status}`);
    assert.ok(r.stdout.includes('missing file'), `expected "missing file", got:\n${r.stdout}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

check('CLI: no path arg -> usage + exit 1 (never 2)', () => {
  const r = spawnSync('node', [SCRIPT], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1, `expected exit 1, got ${r.status}`);
  assert.ok(r.stdout.includes('usage:'), `expected usage line, got:\n${r.stdout}`);
});

check('CLI: header-only PASS -> exit 0, no stdout violations', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(work, HEADER_ONLY);
    const r = spawnSync('node', [SCRIPT, p], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `expected exit 0, got ${r.status}\n${r.stdout}`);
    assert.strictEqual(r.stdout.trim(), '');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

check('CLI: populated-valid PASS -> exit 0', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(work, POPULATED_VALID);
    const r = spawnSync('node', [SCRIPT, p], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `expected exit 0, got ${r.status}\n${r.stdout}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

check('CLI: violation fixture -> exit 1, violation printed one-per-line', () => {
  const work = mkwork();
  try {
    const p = writeRoadmap(
      work,
      `# Roadmap\n\n${HEADER}\n${SEP}\n| auth | pending | login | med | [] | scope |\n`
    );
    const r = spawnSync('node', [SCRIPT, p], { encoding: 'utf8' });
    assert.strictEqual(r.status, 1, `expected exit 1, got ${r.status}`);
    assert.ok(r.stdout.includes("status 'pending' not in"), `expected status violation on stdout, got:\n${r.stdout}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
