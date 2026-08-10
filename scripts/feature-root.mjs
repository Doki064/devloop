#!/usr/bin/env node
// devloop feature-root — read-only resolver for the feature root (FR): a per-slug git worktree at
// .devloop/worktrees/<slug>, or the repo root itself when no worktree exists (in-tree, today's
// behavior). Three states, fail-closed on ambiguity: a directory at
// that path that git does NOT recognize as a registered worktree is never guessed at — corrupt or
// half-created state STOPs instead of silently picking a root and splitting artifacts across two.
//
// Read-only: this file never creates, removes, or writes anything — worktree-start.mjs owns the
// writes (reads and writes never share a helper name).
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function safeRealpath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return resolve(p);
  }
}

function registeredWorktreePaths(cwd) {
  // stderr ignored: a failure here (not a repo) is an EXPECTED control-flow branch (-> ambiguous),
  // not a real error — execFileSync's sync stderr-inherit-by-default would otherwise leak git's
  // raw "fatal: not a git repository" text into every caller's transcript.
  const out = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return out
    .split('\n')
    .filter((l) => l.startsWith('worktree '))
    .map((l) => l.slice('worktree '.length));
}

// Returns { state: 'worktree' | 'in-tree' | 'ambiguous', root: <abs path or cwd> }.
export function resolveFeatureRoot(slug, cwd = process.cwd()) {
  const wtDir = join(cwd, '.devloop', 'worktrees', slug);

  let dirExists;
  try {
    fs.statSync(wtDir);
    dirExists = true;
  } catch {
    dirExists = false;
  }
  if (!dirExists) return { state: 'in-tree', root: cwd };

  // Directory is present — it must be a git-registered worktree, or this is the ambiguous
  // (half-created/corrupt) state. A git failure here IS ambiguity, not "in-tree": the dir exists,
  // so falling back to treating it as absent would guess (fail-closed on ambiguity, the
  // kill-switch ambiguous-stat precedent).
  try {
    const registered = registeredWorktreePaths(cwd);
    const target = safeRealpath(wtDir);
    const match = registered.some((p) => safeRealpath(p) === target);
    if (match) return { state: 'worktree', root: target };
    return { state: 'ambiguous', root: cwd };
  } catch {
    return { state: 'ambiguous', root: cwd };
  }
}

const USAGE = 'usage: feature-root.mjs <slug>';

function main() {
  const [slug] = process.argv.slice(2);
  if (!slug) {
    console.error(USAGE);
    process.exit(1);
  }

  const { state, root } = resolveFeatureRoot(slug);
  if (state === 'worktree') {
    console.log(root);
    process.exit(0);
  }
  if (state === 'in-tree') {
    process.exit(0); // nothing to print — caller treats cwd as the root
  }
  console.error(`feature-root.mjs: ambiguous — .devloop/worktrees/${slug} exists but is not a registered git worktree`);
  process.exit(2);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
