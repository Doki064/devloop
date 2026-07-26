#!/usr/bin/env node
// devloop roadmap-lint — deterministic lint for the ROADMAP.md contract
// (skills/init/references/ROADMAP.md). Standalone,
// not an intent-lint stage: ROADMAP is root-level and featureless (no INTENT.md, no dirname-derived
// siblings, no stage token) — bending intent-lint's INTENT-anchored contract to fit it is more complex
// and riskier than this ~100-line script. Checks the byte-checkable table rules the schema pins:
//   1. table parses with exactly the six schema columns (slug|status|goal|risk|depends|Boundary),
//   2. slug uniqueness,
//   3. every `depends` entry ([] or [a, b]) resolves to an existing slug in the table,
//   4. status in {active, planned, shipped},
//   5. Boundary cell non-empty per row,
//   6. every data row has exactly the six cells,
//   7. slug cell non-empty per row.
// A header-only table (no data rows) PASSES — the greenfield scaffold state minted by init.
//
// EXIT-CODE PHILOSOPHY (mirrors intent-lint.mjs): this is a GATE, so it exits by outcome, not by "did
// I run" — 0 clean, 1 on any violation OR a missing file OR a usage error; NEVER 2. A hook/CI can chain
// it on exit code without parsing stdout. A missing ROADMAP.md is exit 1 (`missing file`), not a clean
// pass — a lint that passes on absent input lets a broken write look green.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const HEADER = ['slug', 'status', 'goal', 'risk', 'depends', 'Boundary'];
const STATUSES = ['active', 'planned', 'shipped'];

// Parse a markdown table row `| a | b | c |` into trimmed cells (leading/trailing pipe dropped).
function cells(line) {
  const parts = line.split('|');
  return parts.slice(1, -1).map((c) => c.trim());
}

function isSeparatorRow(line) {
  const t = line.trim();
  return t.startsWith('|') && /^[\s|:-]+$/.test(t) && t.includes('-');
}

// Locate the ROADMAP table: the first pipe-row whose first cell is 'slug', plus the contiguous
// pipe-rows that follow it (skipping one optional markdown separator row). Returns header=null if no
// such row exists anywhere in the file.
function findTable(lines) {
  const headerIdx = lines.findIndex((l) => l.trim().startsWith('|') && cells(l)[0] === 'slug');
  if (headerIdx === -1) return { header: null, rows: [] };
  const header = cells(lines[headerIdx]);
  let bodyStart = headerIdx + 1;
  if (bodyStart < lines.length && isSeparatorRow(lines[bodyStart])) bodyStart++;
  const rows = [];
  for (let i = bodyStart; i < lines.length; i++) {
    if (!lines[i].trim().startsWith('|')) break;
    rows.push(cells(lines[i]));
  }
  return { header, rows };
}

// depends cell format is `[]` or `[a, b]`; strip the brackets and split on comma.
function parseDepends(raw) {
  const t = (raw || '').trim();
  const inner = t.startsWith('[') && t.endsWith(']') ? t.slice(1, -1) : t;
  return inner.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
}

export function lint(roadmapPath) {
  let text;
  try {
    text = fs.readFileSync(roadmapPath, 'utf8');
  } catch {
    return [`${roadmapPath}: missing file`];
  }

  const violations = [];
  const lines = text.split(/\r?\n/);
  const { header, rows } = findTable(lines);

  // Rule 1: header must be exactly the six schema columns, in order.
  const headerOk = header && header.length === HEADER.length && HEADER.every((h, i) => header[i] === h);
  if (!headerOk) {
    const found = header ? `| ${header.join(' | ')} |` : 'no table found';
    violations.push(`ROADMAP.md: table header must be exactly '| ${HEADER.join(' | ')} |' (found: ${found})`);
    return violations; // column positions are unknown — row-level rules would be meaningless
  }

  const allSlugs = new Set(rows.map((r) => r[0] || ''));
  const seenSlugs = new Set();
  for (const [i, row] of rows.entries()) {
    const [slug = '', status = '', , , depends = '', boundary = ''] = row;
    const label = slug || `row ${i + 1}`;

    // Rule 2: slug uniqueness.
    if (seenSlugs.has(slug)) violations.push(`ROADMAP.md: duplicate slug '${slug}'`);
    seenSlugs.add(slug);

    // Rule 3: every depends entry resolves to a known slug.
    for (const dep of parseDepends(depends)) {
      if (!allSlugs.has(dep)) violations.push(`ROADMAP.md: row '${label}' depends on unknown slug '${dep}'`);
    }

    // Rule 4: status in {active, planned, shipped}.
    if (!STATUSES.includes(status)) {
      violations.push(`ROADMAP.md: row '${label}' status '${status}' not in {${STATUSES.join(', ')}}`);
    }

    // Rule 5: Boundary non-empty.
    if (boundary.trim() === '') violations.push(`ROADMAP.md: row '${label}' Boundary is empty`);

    // Rule 6: exactly the six schema cells. The positional destructure above silently DROPS extras, so
    // a stray `|` inside Boundary text truncates the row for every reader/renderer while lint reads clean.
    if (row.length !== HEADER.length) {
      violations.push(`ROADMAP.md: row '${label}' has ${row.length} cells, expected ${HEADER.length}`);
    }

    // Rule 7: slug non-empty. A clobbered slug cell makes the row unfindable by spec's planned→active
    // and ship's →shipped flips, while every other rule still passes.
    if (slug === '') violations.push(`ROADMAP.md: row ${i + 1} slug cell is empty`);
  }

  return violations;
}

const USAGE = 'usage: roadmap-lint.mjs <path-to-ROADMAP.md>';

function main() {
  const [roadmapPath] = process.argv.slice(2);
  if (!roadmapPath) {
    console.log(USAGE);
    process.exit(1);
  }
  const violations = lint(roadmapPath);
  for (const v of violations) console.log(v);
  process.exit(violations.length === 0 ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
