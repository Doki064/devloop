#!/usr/bin/env node
// devloop worktree-start — replaces branch-start.mjs at drive's step 1 in worktree mode.
// Checks ALL state before any write: branch-start.mjs:26-29 writes
// .base BEFORE `git switch -c` can fail, so a failed switch leaves a stray .base pointing at a
// branch that was never created — the anti-pattern this file must not repeat. branch-start.mjs
// itself stays untouched; it's still the `worktree: off`/degrade-path helper.
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { atomicWrite } from './atomic-write.mjs';
import { resolveFeatureRoot } from './feature-root.mjs';

const GITIGNORE_LINE = '.devloop/worktrees/';

function currentBranch() {
  return execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8' }).trim();
}

function branchExists(slug) {
  const r = spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${slug}`], { stdio: 'ignore' });
  return r.status === 0;
}

// Parses `git worktree list --porcelain` into [{ path, branch }] — branch is the short name
// (refs/heads/ stripped) or null for a detached worktree.
function worktreeEntries() {
  const out = execFileSync('git', ['worktree', 'list', '--porcelain'], { encoding: 'utf8' });
  const entries = [];
  let cur = null;
  for (const line of out.split('\n')) {
    if (line.startsWith('worktree ')) {
      if (cur) entries.push(cur);
      cur = { path: line.slice('worktree '.length), branch: null };
    } else if (cur && line.startsWith('branch refs/heads/')) {
      cur.branch = line.slice('branch refs/heads/'.length);
    }
  }
  if (cur) entries.push(cur);
  return entries;
}

function safeRealpath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return resolve(p);
  }
}

// Moves main-root specs/<slug>/ into the worktree, merging over a checked-out copy file-by-file
// (uncommitted main-root bytes win — the front-door window (0a/0b) wrote there while FR was still
// the repo root, D2). On the documented revision-cycle re-drive (skills/drive/SKILL.md:230-236)
// specs/<slug>/ can already be TRACKED at main root — those files still must reach the FR (e.g. a
// tracked front-door IMPORT.md on the attach arm) but must NOT be deleted from the user's
// checkout, only shown as clean. So: copy every source into the FR as today, then RESTORE tracked
// sources to HEAD instead of deleting them, and delete only what's untracked. A tracked-AND-
// modified source: its modified bytes are exactly what the copy above already sent to the FR;
// `git restore` puts the main-root copy back to its last-committed state, not a half-deleted one.
function migrateSpecs(wtDir, slug) {
  const src = join('specs', slug);
  if (!fs.existsSync(src)) return;
  const dest = join(wtDir, 'specs', slug);

  mergeInto(src, dest);
  reconcileSrc(src);
}

function mergeInto(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = join(srcDir, entry.name);
    const d = join(destDir, entry.name);
    if (entry.isDirectory()) {
      mergeInto(s, d);
    } else {
      fs.copyFileSync(s, d); // main-root bytes win over the worktree's checked-out copy
    }
  }
}

// Restores tracked sources to HEAD (never deletes them — see migrateSpecs above) and deletes
// whatever's left underneath (untracked). Cleans depth-first so an emptied directory (including
// `src` itself, on the common all-untracked path) is removed too.
function reconcileSrc(src) {
  const tracked = execFileSync('git', ['ls-files', '-z', src], { encoding: 'utf8' })
    .split('\0').filter(Boolean);
  if (tracked.length) {
    execFileSync('git', ['restore', '--', ...tracked], { stdio: 'ignore' });
  }
  removeUntracked(src, new Set(tracked));
  // The all-untracked path removes `src` itself; sweep the now-possibly-empty parent
  // (`specs/`) too, so a fully-migrated feature leaves no empty husk at main root.
  const parent = join(src, '..');
  if (parent !== '.' && fs.existsSync(parent) && fs.readdirSync(parent).length === 0) {
    fs.rmdirSync(parent);
  }
}

function removeUntracked(dir, tracked) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      removeUntracked(p, tracked);
    } else if (!tracked.has(p)) {
      fs.rmSync(p, { force: true });
    }
  }
  if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}

// Appends the worktrees ignore line and commits it — but only when .gitignore itself is clean
// (never stage the user's own in-flight edits). Best-effort: a commit failure warns, never fails
// the run.
function ensureGitignore() {
  const status = execFileSync('git', ['status', '--porcelain', '.gitignore'], { encoding: 'utf8' });
  if (status.trim() !== '') {
    console.error('worktree-start.mjs: .gitignore has local changes — skipping the worktrees ignore line');
    return;
  }

  let content = '';
  try {
    content = fs.readFileSync('.gitignore', 'utf8');
  } catch {
    // no .gitignore yet -> create one
  }
  if (content.split('\n').some((l) => l.trim() === GITIGNORE_LINE)) return; // already present

  const next = content.length && !content.endsWith('\n') ? `${content}\n${GITIGNORE_LINE}\n` : `${content}${GITIGNORE_LINE}\n`;
  fs.writeFileSync('.gitignore', next);

  try {
    execFileSync('git', ['add', '.gitignore'], { stdio: 'ignore' });
    // Pathspec-scoped: anything else the user had already staged (e.g. front-door writes still
    // sitting in the index) must not ride along on this best-effort housekeeping commit.
    execFileSync('git', ['commit', '-m', 'chore(devloop): ignore worktrees dir', '--', '.gitignore'], { stdio: 'ignore' });
  } catch (err) {
    console.error(`worktree-start.mjs: gitignore commit failed: ${err.message}`);
  }
}

function main() {
  const [slug] = process.argv.slice(2);
  if (!slug) {
    console.error('usage: worktree-start.mjs <slug>');
    process.exit(1);
  }

  // Arm 0 (fail-closed, D1's "never guess"): a half-created/corrupt worktree dir STOPs before any
  // other read runs.
  const fr = resolveFeatureRoot(slug);
  if (fr.state === 'ambiguous') {
    console.error(`worktree-start.mjs: ambiguous — .devloop/worktrees/${slug} exists but is not a registered git worktree`);
    process.exit(1);
  }
  if (fr.state === 'worktree') {
    // Arm 1: reuse — idempotent resume, no writes.
    console.log(fr.root);
    process.exit(0);
  }

  // All remaining reads before any write: current branch, branch existence, and who (if anyone)
  // holds it.
  const here = currentBranch();
  const exists = branchExists(slug);
  const entries = exists ? worktreeEntries() : [];
  const cwdReal = safeRealpath(process.cwd());
  const holder = entries.find((e) => e.branch === slug && safeRealpath(e.path) !== cwdReal);

  if (exists && here === slug) {
    // Arm 2: degrade — branch already checked out in the main tree. The caller runs branch-start
    // itself; this helper does not.
    console.log('in-tree');
    process.exit(0);
  }

  if (exists && holder) {
    // Arm 3: STOP — the branch is live in another worktree. A blind create/attach here would
    // race into the same failure branch-start.mjs:26-29 falls into (write state, then the git
    // operation fails) — checked before any write instead.
    console.error(`worktree-start.mjs: branch '${slug}' is already checked out in another worktree: ${holder.path}`);
    process.exit(1);
  }

  const wtDir = resolve('.devloop', 'worktrees', slug);

  if (exists) {
    // Arm 4: attach — branch exists, checked out nowhere. No .base write (today's reuse rule).
    try {
      execFileSync('git', ['worktree', 'add', wtDir, slug], { stdio: 'ignore' }); // git chats on stdout too — must not pollute our own printed path
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  } else {
    // Arm 5: create — from the user's current HEAD. Read HEAD, THEN create the worktree, THEN
    // write .base — never the reverse (branch-start.mjs:26-29's anti-pattern).
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }); // trailing \n, matches `>` redirect
    try {
      execFileSync('git', ['worktree', 'add', '-b', slug, wtDir, 'HEAD'], { stdio: 'ignore' }); // git chats on stdout too — must not pollute our own printed path
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
    atomicWrite(join('.devloop', 'state', `${slug}.base`), sha);
  }

  migrateSpecs(wtDir, slug);
  ensureGitignore();

  console.log(safeRealpath(wtDir));
  process.exit(0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
