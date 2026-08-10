#!/usr/bin/env node
// devloop archive-sweep — replicates ship's retirement step byte-for-byte in behavior
// (skills/ship/SKILL.md's post-push archive step): three fixed lists (docs / .done markers /
// dot-markers) moved into a timestamped .devloop/archive/<slug>/<ts>/ dir, a hard
// tracked-file-never-moved invariant, and a best-effort posture (a single move failure warns, never
// aborts the run).
//
// --keep-docs skips the docs loop (ship's keep mode — the CONSTITUTION.md "Process docs: keep"
// directive retains process docs in branch history; only machine state still retires).
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DOCS = ['INTENT.md', 'RESEARCH.md', 'PLAN.md', 'VERIFY.md', 'REVIEW.md', 'ASSUMPTIONS.md', 'PROGRESS.md'];
const DONE_MARKERS = ['discuss.done', 'research.done', 'spec.done', 'plan.done', 'implement.done'];
const DOT_MARKERS = ['heal-replan', 'plan-replan', 'import-ack', 'plan.snap', 'base'];

// pathspec: git-relative path (no root prefix — `-C gitCwd` already re-seats the relative base).
// gitCwd: undefined -> the caller's own repo view (main cwd); a root -> that root's repo view.
function isTracked(pathspec, gitCwd) {
  try {
    const args = gitCwd ? ['-C', gitCwd, 'ls-files', '--error-unmatch', pathspec] : ['ls-files', '--error-unmatch', pathspec];
    execFileSync('git', args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// UTC yyyymmddTHHMMSSZ — the `date -u +%Y%m%dT%H%M%SZ` feeder it replaces.
function timestamp() {
  const iso = new Date().toISOString(); // 2024-01-01T00:00:00.000Z
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
}

// Moves src into dest if present and untracked. Returns 'moved' | 'skipped-tracked' | 'absent'.
// src: real fs path to move (may be root-prefixed). pathspec: the git-relative path used for the
// tracked check (never root-prefixed — passed alongside gitCwd instead, see isTracked above).
function moveOne(src, pathspec, dest, gitCwd) {
  if (!fs.existsSync(src)) return 'absent'; // missing files skipped silently
  if (isTracked(pathspec, gitCwd)) return 'skipped-tracked'; // HARD INVARIANT: a git-tracked file is never moved
  try {
    fs.renameSync(src, join(dest, basename(src)));
    return 'moved';
  } catch (err) {
    console.error(`archive-sweep: move failed for ${src}: ${err.message}`); // best-effort: warn, keep going
    return 'move-failed';
  }
}

// Exported for the suite: returns the skipped-tracked count.
// `root`: when given, the specs/<slug>/ docs are read/moved FROM `root` (worktree mode — the
// feature root), while the `.devloop/state/` markers AND the `.devloop/archive/` dest stay under
// the caller's own cwd (main root — machine state is never per-feature-root). Tracked-file
// protection runs against each side's own repo view accordingly. Without `root`: byte-identical.
export function sweep(slug, { keepDocs = false, root } = {}) {
  const dest = join('.devloop', 'archive', slug, timestamp());
  fs.mkdirSync(dest, { recursive: true }); // the one hard failure — dest creation is not best-effort

  let skippedTracked = 0;

  if (!keepDocs) {
    for (const f of DOCS) {
      const pathspec = join('specs', slug, f);
      const src = root ? join(root, pathspec) : pathspec;
      if (moveOne(src, pathspec, dest, root) === 'skipped-tracked') skippedTracked++;
    }
  }
  for (const f of DONE_MARKERS) {
    const p = join('.devloop', 'state', slug, f);
    if (moveOne(p, p, dest) === 'skipped-tracked') skippedTracked++;
  }
  for (const m of DOT_MARKERS) {
    const p = join('.devloop', 'state', `${slug}.${m}`);
    if (moveOne(p, p, dest) === 'skipped-tracked') skippedTracked++;
  }

  try { fs.rmdirSync(dest); } catch { /* non-empty (something skipped-tracked/kept) or already gone */ }

  return skippedTracked;
}

function main() {
  const args = process.argv.slice(2);
  const keepDocs = args.includes('--keep-docs');
  let root;
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--keep-docs') continue;
    if (a === '--root') { root = args[++i]; continue; }
    positional.push(a);
  }
  const slug = positional[0];
  if (!slug) {
    console.error('usage: archive-sweep.mjs <slug> [--keep-docs] [--root <dir>]');
    process.exit(1);
  }
  try {
    const skipped = sweep(slug, { keepDocs, root });
    console.log(String(skipped)); // the skip count — the only stdout output
    process.exit(0);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
