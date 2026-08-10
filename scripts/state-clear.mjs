#!/usr/bin/env node
// devloop state-clear — variadic marker clear. Replaces the many `rm -f
// .devloop/state/...` sites (drive/discuss/implement/review/ship/verify, ~30 call sites — the most
// repeated compound operation in the corpus). Deletes each argv target if present, like `rm -f`.
//
// Atomic refusal: if ANY target is outside .devloop/state/, the WHOLE call refuses before
// deleting anything — a partial clear (some markers gone, others not) would leave a resume in an
// unrecoverable half-state.
//
// Excluded from stage-guard's marker-write twin, mirroring `rm`'s own exclusion: the
// sanctioned marker clear IS a delete, and denying it would wedge every guarded stage's exit.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { hasDotDotSegment } from './untracked-sweep.mjs';

// Prefix-match alone is NOT containment: `.devloop/state/../../etc/x` matches this regex (it starts
// with the fenced prefix) yet resolves outside the fence. hasDotDotSegment (untracked-sweep.mjs's own
// containment predicate, imported not re-derived) closes that — a target carrying any exact `..`
// segment is refused regardless of what prefix it also happens to match.
const SCOPE_RE = /(?:^|\/)\.devloop\/state\//;
function underDevloopState(p) {
  const norm = p.replace(/\\/g, '/');
  return SCOPE_RE.test(norm) && !hasDotDotSegment(norm);
}

function main() {
  const targets = process.argv.slice(2);
  if (targets.length === 0) {
    console.error('usage: state-clear.mjs <target> [<target> ...]  (each must be under .devloop/state/)');
    process.exit(1);
  }

  const bad = targets.find((t) => !underDevloopState(t));
  if (bad) {
    console.error(`state-clear.mjs: refusing — target outside .devloop/state/: ${bad}`);
    process.exit(1); // atomic refusal: nothing below runs
  }

  for (const t of targets) {
    try {
      fs.rmSync(t, { force: true, recursive: true }); // missing = fine, like `rm -f`
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  }
  process.exit(0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
