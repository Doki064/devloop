#!/usr/bin/env node
// devloop untracked-sweep — deletes every `??` (untracked) entry `git status --porcelain` reports
// under a directory. Covers learn's post-write sweep note: "delete every untracked file that newly
// appeared under docs/learn/" (skills/learn/SKILL.md) — a DYNAMIC set discovered via git status,
// distinct from state-clear's fixed-list clear. Exit 0 (deleting nothing is success), 2 on git
// failure or a bad <dir>.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const USAGE = 'usage: untracked-sweep.mjs <dir>  (relative path, no .. segments)';

// Exported: the true containment predicate (a path with any exact `..` segment can escape a prefix
// fence no matter how it's anchored) — state-clear.mjs and atomic-write.mjs import this rather than
// re-deriving it, so the traversal rule lives in exactly one place.
export function hasDotDotSegment(p) {
  return p.replace(/\\/g, '/').split('/').includes('..');
}

function isBadDir(dir) {
  const norm = dir.replace(/\\/g, '/');
  return norm.startsWith('/') || hasDotDotSegment(dir);
}

function main() {
  const [dir] = process.argv.slice(2);
  if (!dir || isBadDir(dir)) {
    console.error(USAGE);
    process.exit(2);
  }

  let out;
  try {
    // -z: NUL-delimited, unquoted paths — a plain newline-text parse silently drops any git-quoted
    // path (spaces, non-ASCII, control chars all trigger git's C-style quoting under --porcelain).
    out = execFileSync('git', ['status', '--porcelain', '-z', '--', dir], { encoding: 'utf8' });
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }

  const entries = out.split('\0').filter((e) => e.length > 0);
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const xy = entry.slice(0, 2);
    // A rename/copy record (`R `/`C ` in the index column) carries a SECOND NUL-terminated field —
    // the original path — immediately after; skip it so it's never misread as its own record. `??`
    // (untracked) never takes this shape, but other entries `git status` returns under `dir` can.
    if (xy[0] === 'R' || xy[0] === 'C') i++;
    if (xy !== '??') continue;
    const p = entry.slice(3);
    // best-effort: an untracked entry can be a file or a whole directory (default --porcelain
    // doesn't recurse into one) — recursive+force covers both, missing is a no-op.
    try { fs.rmSync(p, { force: true, recursive: true }); } catch { /* already gone — fine */ }
  }
  process.exit(0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
