#!/usr/bin/env node
// devloop suite-gate — DEV TOOLING for building devloop, not part of the shipped plugin (M3,
// anthropic-guidance round). PreToolUse gate on Bash: a `git commit` that has `scripts/` or
// `hooks/` changes staged must have the full suite green — the hook runs all suites itself, so
// "did you run the tests" stops being prose (CLAUDE.md's deterministic-rules-become-hooks contract
// applied to the build layer).
//
// Fail polarity: everything fails OPEN (malformed stdin, git errors, non-commit commands, commits
// aimed outside this repo via -C) — the threat is forgetting to run suites, not an adversary. The
// one deny: a suite that exits nonzero (or cannot be spawned — unprovable green is not green).
// Bash-only matcher: the dev environment is WSL/zsh; PowerShell parity is a product concern.
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// GATED_RE matches paths git itself emits (diff --name-only / ls-files -o), which are always
// files, never bare directories — `hooks` alone can't appear here, only `hooks/x`. A `(\/|$)`
// widening would only matter for raw command-arg strings (e.g. `git add hooks`), which this
// gate never inspects directly; the union below re-derives real file paths from git instead.
export const GATED_RE = /^(scripts|hooks)\//;

// Flags on the commit segment that consume the following token as a value (so that token is
// never mistaken for a pathspec). Combined short flags carrying `m` (-am, -qm…) work the same
// way as -m and are handled separately below.
const VALUE_FLAGS = new Set(['-m', '--message', '-c', '--author', '--date', '-C', '-F', '--file']);

// True if the commit segment carries any bare (non-flag, non-flag-value) token after `commit` —
// i.e. pathspec-form `git commit <paths> -m …`. Deliberately over-approximate: quoted -m values
// are skipped correctly, but anything else that isn't a recognized flag counts as a pathspec, and
// an overmatch only costs an extra suite run (the safe direction).
function hasPathspec(seg) {
  const idx = seg.search(/\bcommit\b/);
  if (idx === -1) return false;
  const tokens = seg.slice(idx + 'commit'.length).match(/"[^"]*"|'[^']*'|\S+/g) || [];
  let skipNext = false;
  for (const tok of tokens) {
    if (skipNext) { skipNext = false; continue; }
    if (tok[0] === '-') {
      if (VALUE_FLAGS.has(tok) || (tok[1] !== '-' && tok.includes('m'))) skipNext = true;
      continue;
    }
    return true;
  }
  return false;
}

// Parses a shell command for a `git … commit` in any &&/;-chained segment (pipes and separators
// bound the match, so `git log | grep commit` never trips). Returns null for non-commits, else
// { dashC: <path or null>, all: <bool for -a/-am/--all>, wide: <bool — a `git add` anywhere in
// the command, or a pathspec on the commit itself; both stage additional paths at commit time
// that `diff --cached` alone, taken BEFORE the command runs, cannot see>. `rtk git commit`
// matches too (the user's rtk hook may rewrite commands before this hook sees them).
export function commitTarget(cmd) {
  const m = /\bgit\b(?:\s+-C\s+("[^"]+"|'[^']+'|\S+))?[^|;&]*?\bcommit\b/.exec(cmd);
  if (!m) return null;
  // Flags follow the `commit` word, i.e. sit past the (lazy) match span — scan the whole
  // pipe/separator-bounded segment the match starts in. Overmatch (a `-a` inside a quoted
  // message) only adds the harmless unstaged-diff check.
  const seg = cmd.slice(m.index).split(/[|;&]/, 1)[0];
  return {
    dashC: m[1] ? m[1].replace(/^['"]|['"]$/g, '') : null,
    all: /(^|\s)-am?\b|\s--all\b/.test(seg),
    wide: /\bgit\s+add\b/.test(cmd) || hasPathspec(seg),
  };
}

function deny(reason) {
  console.log(JSON.stringify({
    decision: 'block',
    reason,
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
}

function main() {
  let payload;
  try {
    payload = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return; // unreadable/malformed → allow
  }
  if (payload?.tool_name !== 'Bash') return;
  const cmd = String(payload?.tool_input?.command ?? '');
  const t = commitTarget(cmd);
  if (!t) return;

  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  // `git -C <elsewhere> commit` (fixture repos) is not this repo's commit — allow.
  if (t.dashC && resolve(payload?.cwd ?? root, t.dashC) !== resolve(root)) return;

  let changed;
  try {
    changed = execFileSync('git', ['-C', root, 'diff', '--cached', '--name-only'], { encoding: 'utf8' })
      .split('\n');
    if (t.all || t.wide) {
      // -a/-am/--all, `git add …`, and pathspec-form commits all stage tracked modifications at
      // commit time; --cached alone (inspected BEFORE the command runs) would miss them.
      changed = changed.concat(
        execFileSync('git', ['-C', root, 'diff', '--name-only'], { encoding: 'utf8' }).split('\n'));
    }
    if (t.wide) {
      // `git add` and pathspec-form commits can also stage previously-untracked files, which
      // `git diff` never reports (tracked-only). Over-approximate rather than parse pathspecs.
      changed = changed.concat(
        execFileSync('git', ['-C', root, 'ls-files', '-o', '--exclude-standard'], { encoding: 'utf8' })
          .split('\n'));
    }
  } catch {
    return; // git failed → allow
  }
  if (!changed.some((f) => GATED_RE.test(f))) return;

  let suites;
  try {
    suites = [
      ...readdirSync(join(root, 'scripts')).map((f) => join('scripts', f)),
      ...readdirSync(join(root, 'hooks', 'scripts')).map((f) => join('hooks', 'scripts', f)),
    ].filter((f) => f.endsWith('.test.mjs'));
  } catch {
    return; // tree layout changed under us → allow
  }
  const failed = suites.filter(
    (f) => spawnSync(process.execPath, [f], { cwd: root, stdio: 'ignore' }).status !== 0);
  if (failed.length) {
    deny(`suite-gate: scripts/ or hooks/ changes are staged and the full suite is not green — `
      + `failing: ${failed.join(', ')}. A failing test is evidence about the code: fix the code `
      + `(or justify the test change), then retry the commit.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
