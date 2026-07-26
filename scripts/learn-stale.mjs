#!/usr/bin/env node
// devloop learn-stale — deterministic staleness checker for the docs/learn/*.md reference-doc
// family (skills/learn/references/LEARN.md contract). Standalone, not an intent-lint stage: like
// roadmap-lint, this is root-level and featureless — no INTENT.md, no dirname-derived siblings.
//
// A `docs/learn/*.md` file is devloop-owned iff its FIRST line STARTS with the stamp opener:
//   <!-- devloop-learn: sha=<40-hex-sha> scope=<space-separated path prefixes> -->
// Anything else is FOREIGN — never touched, never stale, listed informationally only (never-clobber;
// a brownfield repo may already have its own docs/learn/). Starts-with, not contains: it matches the
// writer and both prose detectors (skills/learn/SKILL.md, skills/drive/SKILL.md), so a foreign doc
// that merely MENTIONS devloop-learn in line 1 is never claimed and rewritten. An entry whose first
// line can't be read at all (a directory named `*.md`, a dangling symlink, permissions) is foreign
// too — the never-touch direction, and never a crash.
//
// Staleness rules (each independently fixture-tested):
//   1. token present but stamp fails to parse (bad/missing 40-hex sha, empty scope) -> stale
//      (no-stamp-parse).
//   2. stamp sha not present in the repo (history rewrite, shallow clone) -> stale (unknown-sha),
//      never a crash.
//   3. `git diff --name-only <sha>..HEAD` — with docs/learn/ and .devloop/CONSTITUTION.md excluded from the
//      drift set (learn's own outputs; otherwise the chore(learn) commit that lands a doc would
//      self-stale it) — intersected with the doc's scope prefixes via `startsWith` on normalized
//      paths (prefixes, not globs — zero-dep, no glob lib in stdlib) -> stale (drift) on any hit.
//   4. drift only outside every scope prefix -> fresh.
//   5. the doc itself dirty in the working tree (`git status --porcelain -- <file>`, modified or
//      untracked) -> stale (uncommitted) — even when its own stamp sha equals HEAD, so an
//      interrupted pass that fully rewrote a doc can't read fresh by its own uncommitted stamp.
//   6. no stamped docs (docs/learn/ absent, empty, or all-foreign) -> the clean empty state.
//
// EXIT-CODE PHILOSOPHY (mirrors roadmap-lint.mjs): exits by outcome — 0 no stale docs (including
// the no-stamped-docs states), 1 any stale, NEVER 2. A git failure that prevents a determination
// (not the deliberate unknown-sha check, an unexpected error) is conservative: the affected doc is
// marked stale with a stated evidence string, never a crash.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const STAMP_OPENER_RE = /^<!--\s*devloop-learn:/;
const STAMP_RE =/^<!--\s*devloop-learn:\s*sha=([0-9a-fA-F]{40})\s+scope=(.*?)\s*-->\s*$/;

// git emits forward slashes; normalize any backslashes so startsWith works cross-platform.
function normalize(p) {
  return p.replace(/\\/g, '/');
}

function readFirstLine(filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  const nl = text.indexOf('\n');
  const line = nl === -1 ? text : text.slice(0, nl);
  return line.replace(/\r$/, '');
}

// Returns { sha, scope } or null if the stamp line doesn't parse (bad/missing sha, empty scope).
function parseStamp(line) {
  const m = line.match(STAMP_RE);
  if (!m) return null;
  const sha = m[1];
  const scope = m[2].trim().split(/\s+/).map(normalize).filter(Boolean);
  if (scope.length === 0) return null;
  return { sha, scope };
}

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

// Learn's own outputs are always excluded from the drift set (self-stale prevention), regardless
// of a doc's declared scope — belt and braces alongside the writer-side convention (C) of never
// scoping a doc to `docs/learn/` or `.devloop/CONSTITUTION.md`.
function isExcluded(relPath) {
  const n = normalize(relPath);
  return n.startsWith('docs/learn/') || n === '.devloop/CONSTITUTION.md';
}

export function learnStale(cwd = process.cwd()) {
  const learnDir = path.join(cwd, 'docs', 'learn');
  const docs = [];
  const foreign = [];

  let entries;
  try {
    entries = fs.readdirSync(learnDir).filter((f) => f.endsWith('.md')).sort();
  } catch {
    return { docs, foreign }; // absent docs/learn dir = the clean empty state (rule 6)
  }

  for (const name of entries) {
    const absPath = path.join(learnDir, name);
    const relPath = normalize(path.join('docs', 'learn', name));
    let firstLine;
    try {
      firstLine = readFirstLine(absPath);
    } catch {
      foreign.push(relPath); // unreadable entry (dir named *.md, dangling symlink, perms) -> foreign
      continue;
    }

    if (!STAMP_OPENER_RE.test(firstLine)) {
      foreign.push(relPath); // ownership preamble: line 1 doesn't OPEN with the stamp -> foreign, never stale
      continue;
    }

    const parsed = parseStamp(firstLine);

    try {
      // Rule 5: dirty working tree wins regardless of what the parse/sha/drift checks below would
      // say (a doc stamped with sha === HEAD but never committed must still read stale) — this
      // runs BEFORE the parse-fail bail so a doc that is both dirty AND has a corrupt/unparseable
      // stamp still reports 'uncommitted', never 'no-stamp-parse' (a downstream consumer treats
      // no-stamp-parse as already-committed, which would be false for this edge).
      const porcelain = git(cwd, ['status', '--porcelain', '--', relPath]);
      if (porcelain) {
        docs.push({
          file: relPath,
          status: 'stale',
          reason: 'uncommitted',
          evidence: `working tree dirty: ${porcelain.split('\n')[0]}`,
        });
        continue;
      }

      if (!parsed) {
        docs.push({
          file: relPath,
          status: 'stale',
          reason: 'no-stamp-parse',
          evidence: `unparseable stamp line: ${firstLine}`,
        });
        continue;
      }

      const { sha, scope } = parsed;

      // Rule 2: stamp sha must resolve to a real commit.
      try {
        git(cwd, ['cat-file', '-e', `${sha}^{commit}`]);
      } catch {
        docs.push({
          file: relPath,
          status: 'stale',
          reason: 'unknown-sha',
          evidence: `sha ${sha} not found in repository history`,
        });
        continue;
      }

      // Rules 3/4: drift intersecting scope, with learn's own outputs excluded.
      const diffOut = git(cwd, ['diff', '--name-only', `${sha}..HEAD`]);
      const changed = diffOut ? diffOut.split('\n').map(normalize) : [];
      const relevant = changed.filter((p) => !isExcluded(p));
      const drifted = relevant.filter((p) => scope.some((prefix) => p.startsWith(prefix)));

      if (drifted.length > 0) {
        const behind = git(cwd, ['rev-list', '--count', `${sha}..HEAD`]);
        docs.push({
          file: relPath,
          status: 'stale',
          reason: 'drift',
          evidence: `${drifted[0]} (${behind} commit(s) behind)`,
        });
      } else {
        docs.push({ file: relPath, status: 'fresh', reason: null, evidence: null });
      }
    } catch (e) {
      // Conservative fallback: an unexpected git failure (not the deliberate unknown-sha check
      // above) prevents a determination — never crash, treat as stale with a stated reason.
      docs.push({
        file: relPath,
        status: 'stale',
        reason: 'unknown-sha',
        evidence: `git determination failed: ${e.message}`,
      });
    }
  }

  return { docs, foreign };
}

function main() {
  const [cwdArg] = process.argv.slice(2);
  const cwd = cwdArg ? path.resolve(cwdArg) : process.cwd();
  const { docs, foreign } = learnStale(cwd);

  for (const f of foreign) console.log(`foreign ${f}`);
  for (const d of docs) {
    if (d.status === 'fresh') console.log(`fresh ${d.file}`);
    else console.log(`stale(${d.reason}) ${d.file} — ${d.evidence}`);
  }

  const anyStale = docs.some((d) => d.status === 'stale');
  process.exit(anyStale ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
