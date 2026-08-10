#!/usr/bin/env node
// devloop hash-match — read-only hash/byte compares. Replaces the `sed -n
// 's/^artifact=//p' ... | git hash-object`-style continuity checks and `cmp` byte compares scattered
// across drive/doctor-scan. Exit-code contract: 0 = match, 1 = mismatch, 2 = usage/IO error, and for
// `stamp` mode ONLY: 3 = the marker carries no `artifact=` line at all (unstamped — a pre-hash-
// stamping marker or a never-stamped one) — distinct from 1 so a caller can tell "nothing to check,
// skip" (drive's existing back-compat fail-open) apart from "checked and it disagrees" (a real
// mismatch, clear the marker). `bare`/`files` modes never emit 3 — a bare-mode marker either holds a
// valid sha1 or doesn't, there is no separate "unstamped" shape to distinguish there.
//
// `stamp` parses the same `^artifact=<sha1>$` shape doctor-scan.mjs's own hash-stamped-marker parity
// rule parses (same file, `HASH_ARTIFACT`/`hashStaleNames`), but this script owns its OWN regex
// rather than importing doctor-scan.mjs — doctor-scan carries a 71K test surface this helper has no
// business dragging into scope. The exit-3 split mirrors doctor-scan's own polarity there: an absent
// `artifact=` line skips the rule entirely, a present-but-malformed one is treated as a mismatch.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const STAMP_RE = /^artifact=([0-9a-f]{40})$/m; // same parse as doctor-scan.mjs's hash-stamp rule, owned here
const BARE_RE = /^[0-9a-f]{40}$/;

function gitHash(file) {
  // stderr piped, not inherited: a missing artifact must yield the exit code alone, never
  // git's own `fatal:` noise on the caller's stream.
  return execFileSync('git', ['hash-object', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

// Returns an exit code directly (0/1/2/3) — never throws. Mirrors doctor-scan.mjs's own
// hash-stamped-marker polarity: no `artifact=` line at all -> 3 (unstamped, nothing to check); an
// `artifact=` line present but malformed -> 1 (a real mismatch — it can never equal a valid hash).
function compareStamp(markerPath, artifactPath) {
  let content;
  try {
    content = fs.readFileSync(markerPath, 'utf8');
  } catch {
    return 2; // marker unreadable — an IO error, not a content verdict
  }
  if (!/^artifact=/m.test(content)) return 3; // no stamp at all -> unstamped, back-compat skip
  const m = content.match(STAMP_RE);
  if (!m) return 1; // artifact= present but malformed -> can never equal a real hash -> mismatch
  let hash;
  try {
    hash = gitHash(artifactPath);
  } catch {
    return 2; // artifact unreadable/not a git object — IO error
  }
  return m[1] === hash ? 0 : 1;
}

function compareBare(markerPath, artifactPath) {
  let content;
  try {
    content = fs.readFileSync(markerPath, 'utf8').trim();
  } catch {
    return 2;
  }
  if (!BARE_RE.test(content)) return 1; // present but not a bare sha1 -> can never equal a real hash
  let hash;
  try {
    hash = gitHash(artifactPath);
  } catch {
    return 2;
  }
  return content === hash ? 0 : 1;
}

function compareFiles(a, b) {
  let ba;
  let bb;
  try {
    ba = fs.readFileSync(a);
    bb = fs.readFileSync(b);
  } catch {
    return 2;
  }
  return ba.equals(bb) ? 0 : 1;
}

const USAGE = [
  'usage: hash-match.mjs stamp <marker> <artifact>',
  '       hash-match.mjs bare <marker> <artifact>',
  '       hash-match.mjs files <a> <b>',
].join('\n');

function main() {
  const [mode, x, y] = process.argv.slice(2);
  if (!mode || !x || !y) {
    console.error(USAGE);
    process.exit(2);
  }
  let code;
  if (mode === 'stamp') code = compareStamp(x, y);
  else if (mode === 'bare') code = compareBare(x, y);
  else if (mode === 'files') code = compareFiles(x, y);
  else {
    console.error(`hash-match.mjs: unknown mode: ${mode}\n${USAGE}`);
    process.exit(2);
  }
  process.exit(code);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
