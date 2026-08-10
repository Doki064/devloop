#!/usr/bin/env node
// devloop commit-if-staged — the `git add <paths> && git diff --cached --quiet || git commit -m
// "<subject>"` idiom repeated at 13+ call sites (adopt/decompose/discuss/drive/init/learn/ship/spec).
// All git calls go through execFileSync argv, never a shell string.
//
// The `-m` flag name is LOAD-BEARING: tdd-gate.mjs parses a quoted `-m`/`--message` value from
// the RAW BASH COMMAND STRING (`hooks/scripts/tdd-gate.mjs:41-42`), position-independent. tdd-gate's
// commit channel recognizes this helper via a widened matcher and
// reuses that existing parse UNMODIFIED against the `-m "<subject>"` this script's own argv carries —
// renaming this flag would silently break that reuse.
import { execFileSync, spawnSync } from 'node:child_process';
import { globSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const USAGE = 'usage: commit-if-staged.mjs --path <p> [--path <p> ...] -m <subject> [--root <dir>]';

// A `--path` value containing a glob metacharacter. Without --root, git's own pathspec matching
// handles this (as it always has — the Bash tool's shell has usually already expanded the glob
// against its own cwd before argv ever reaches this script). WITH --root, the caller's shell may be
// seated at the MAIN root while the pattern's target directory only exists inside the feature root
// (worktree mode moved specs/<slug>/ there) — the shell then finds no match and passes the literal
// pattern through unexpanded, so this script must expand it itself, relative to --root.
const GLOB_RE = /[*?[]/;

function parseArgs(args) {
  const paths = [];
  let subject;
  let root;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--path') {
      const v = args[++i];
      if (v === undefined) return null;
      paths.push(v);
    } else if (a === '-m') {
      const v = args[++i];
      if (v === undefined) return null;
      subject = v;
    } else if (a === '--root') {
      const v = args[++i];
      if (v === undefined) return null;
      root = v;
    } else {
      return null;
    }
  }
  if (paths.length === 0 || subject === undefined) return null;
  return { paths, subject, root };
}

// Expands any glob-bearing path relative to `root`; a plain literal path passes through unchanged
// (git resolves it against `-C root` itself). A glob with zero matches also passes through
// unchanged — git's own "did not match any files" pathspec error is the correct failure, not a
// silently-empty git-add call.
function resolvePaths(paths, root) {
  if (!root) return paths;
  const out = [];
  for (const p of paths) {
    if (!GLOB_RE.test(p)) {
      out.push(p);
      continue;
    }
    const matches = globSync(p, { cwd: root });
    out.push(...(matches.length ? matches : [p]));
  }
  return out;
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed) {
    console.error(USAGE);
    process.exit(1);
  }
  const { paths, subject, root } = parsed;
  const gitSeat = root ? ['-C', root] : [];
  const resolvedPaths = resolvePaths(paths, root);

  try {
    execFileSync('git', [...gitSeat, 'add', ...resolvedPaths], { stdio: 'inherit' });
  } catch {
    process.exit(1); // git add failure
  }

  // Pathspec-scoped on BOTH the no-op check and the commit itself, and by the SAME resolvedPaths —
  // a foreign file the caller had already staged (outside this script's own --path args) must
  // never ride along. Scoping only the commit and not this check breaks the exit-0 no-op contract:
  // a foreign staged file makes the unscoped diff non-quiet, so the pathspec'd commit below would
  // then find nothing of its own to commit and error.
  const diff = spawnSync('git', [...gitSeat, 'diff', '--cached', '--quiet', '--', ...resolvedPaths], { stdio: 'ignore' });
  if (diff.status === 0) {
    process.exit(0); // nothing staged for our paths -> nothing to commit
  }

  try {
    // `git commit -- <pathspec>` commits only the named paths' current index/working-tree content
    // and leaves any other staged (foreign) entries untouched in the index — verified against real
    // git, not assumed.
    execFileSync('git', [...gitSeat, 'commit', '-m', subject, '--', ...resolvedPaths], { stdio: 'inherit' });
  } catch {
    process.exit(1); // git commit failure
  }
  process.exit(0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
