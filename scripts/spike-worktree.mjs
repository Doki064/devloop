#!/usr/bin/env node
// devloop spike-worktree — mirrors agents/researcher.md:76-82's spike procedure. Stays under
// os.tmpdir(): only `mktemp` was POSIX, and a checkout inside .devloop/state/ would orphan on
// crash with no sweep covering it. `create` PRINTS the worktree path — the model transcribes it, since
// the ban on shell syntax removes the `wt=` shell variable that would otherwise carry it across steps.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function create(slug, qN) {
  const dir = mkdtempSync(join(tmpdir(), 'devloop-spike-'));
  const wt = join(dir, 'spike');
  execFileSync('git', ['worktree', 'add', '-b', `devloop-spike-${slug}-${qN}`, wt, 'HEAD'], { stdio: 'ignore' });
  return wt;
}

// Best-effort teardown — always succeeds from the caller's point of view (warn, never throw).
export function remove(path, branch) {
  try {
    execFileSync('git', ['worktree', 'remove', '--force', path], { stdio: 'ignore' });
  } catch (err) {
    console.error(`spike-worktree: worktree remove failed: ${err.message}`);
  }
  try {
    execFileSync('git', ['branch', '-D', branch], { stdio: 'ignore' });
  } catch (err) {
    console.error(`spike-worktree: branch delete failed: ${err.message}`);
  }
}

const USAGE = 'usage: spike-worktree.mjs create <slug> <qN>  |  spike-worktree.mjs remove <path> <branch>';

function main() {
  const [mode, a, b] = process.argv.slice(2);
  if (mode === 'create' && a && b) {
    try {
      console.log(create(a, b)); // the only stdout — no shell variable to carry it
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
    process.exit(0);
  } else if (mode === 'remove' && a && b) {
    remove(a, b);
    process.exit(0); // best-effort posture — always exit 0
  } else {
    console.error(USAGE);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
