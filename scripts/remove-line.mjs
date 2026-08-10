#!/usr/bin/env node
// devloop remove-line — deletes every line exactly equal (trailing-whitespace-trimmed) to a literal.
// Covers learn's CONSTITUTION.md line removal (skills/learn/SKILL.md's brownfield-deferral HTML
// comment cleanup, identified by content match, not a line number or a named marker path).
//
// Deliberately UNSCOPED, unlike the .devloop/state/ helpers: its real target (CONSTITUTION.md) lives
// OUTSIDE .devloop/state/, so it cannot join atomic-write's CLI scoping. It therefore JOINS
// DEVLOOP_WRITE_RE (wired in step 2) — documented here so the guard-widening step doesn't have to
// re-derive it.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { atomicWrite } from './atomic-write.mjs';

const USAGE = 'usage: remove-line.mjs <file> <line-literal>';

function trimTrailing(s) {
  return s.replace(/[ \t]+$/, '');
}

function main() {
  const [file, literal] = process.argv.slice(2);
  if (!file || literal === undefined) {
    console.error(USAGE);
    process.exit(2);
  }

  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    console.error(`remove-line.mjs: file not found: ${file}`);
    process.exit(2);
  }

  const want = trimTrailing(literal);
  const kept = text.split(/\r?\n/).filter((l) => trimTrailing(l) !== want);
  atomicWrite(file, kept.join('\n'));
  process.exit(0); // exit 0 whether or not a line matched
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
