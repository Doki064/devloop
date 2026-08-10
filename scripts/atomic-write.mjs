#!/usr/bin/env node
// devloop atomic-write — Phase-2 resume plumbing. A resume marker/pointer must never be observed
// half-written: write to a same-dir temp file, fsync it, rename (atomic same-dir replace, correct on
// Windows too), then best-effort fsync the parent dir. Node built-ins only.
//
// The CLI grew content sources so skills never need a POSIX feeder piped in —
// --stamp/--artifact/--hash/--line/--from. stdin stays working for compatibility but is caller-less
// after the de-shell (ponytail: no live call site now; kept because removing a
// working, still-documented fallback here is out of scope).
//
// Path scoping (target must be under .devloop/state/) lives ONLY in the CLI's main(), never in
// the exported atomicWrite(): the export's own regression suite drives it against os.tmpdir(), and
// scoping the export would force weakening that guard. Other helpers (branch-start.mjs, remove-line.mjs)
// import atomicWrite() directly and are unaffected by the CLI's scoping.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hasDotDotSegment } from './untracked-sweep.mjs';

// once=true → idempotent no-op if target already exists (never overwrite a marker that's already there).
export function atomicWrite(target, content, { once = false } = {}) {
  if (once) {
    try { fs.statSync(target); return; } catch { /* doesn't exist → proceed to write */ }
  }

  const dir = dirname(target);
  fs.mkdirSync(dir, { recursive: true });

  const tmp = `${target}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, content);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }

  fs.renameSync(tmp, target);

  // ponytail: best-effort dir fsync — Windows/some FS can't fsync a directory handle; rename is durable
  // enough there. Still call fsyncSync so it fires where supported.
  try {
    const dirfd = fs.openSync(dir, 'r');
    try { fs.fsyncSync(dirfd); } finally { fs.closeSync(dirfd); }
  } catch { /* dir fsync unsupported on this platform — rename already committed */ }
}

const USAGE = 'usage: atomic-write.mjs [--once] ' +
  '[--stamp | --artifact <path> | --hash <path> | --line <text>... | --from <path>] <target>  ' +
  '(default content source: stdin)';

function usageError(msg) {
  console.error(msg || USAGE);
  process.exit(1);
}

// The resolved target must be under .devloop/state/, segment-anchored, separators normalized —
// absolute or relative both accepted (real Edit/Write-style callers may pass either). Prefix-match
// alone is NOT containment: `.devloop/state/../../etc/x` matches the regex (it starts with the
// fenced prefix) yet resolves outside it — hasDotDotSegment (untracked-sweep.mjs's own containment
// predicate, imported not re-derived) refuses any target carrying an exact `..` segment too.
const SCOPE_RE = /(?:^|\/)\.devloop\/state\//;
function underDevloopState(p) {
  const norm = p.replace(/\\/g, '/');
  return SCOPE_RE.test(norm) && !hasDotDotSegment(norm);
}

function gitHashObject(file) {
  return execFileSync('git', ['hash-object', file], { encoding: 'utf8' }).trim();
}

function main() {
  const args = process.argv.slice(2);
  let once = false;
  let stamp = false;
  let artifactPath;
  let hashPath;
  let fromPath;
  const lineArgs = [];
  const positionals = [];

  // Explicit parse: every flag that takes a value consumes the NEXT argv slot, so a flag's own value
  // can never be mistaken for the target (the old `args.find(a => !a.startsWith('--'))` picked the
  // FIRST bare token — a flag value that happened to come first would silently become the target).
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--once') { once = true; continue; }
    if (a === '--stamp') { stamp = true; continue; }
    if (a === '--artifact') { artifactPath = args[++i]; if (artifactPath === undefined) usageError('--artifact requires a path'); continue; }
    if (a === '--hash') { hashPath = args[++i]; if (hashPath === undefined) usageError('--hash requires a path'); continue; }
    if (a === '--from') { fromPath = args[++i]; if (fromPath === undefined) usageError('--from requires a path'); continue; }
    if (a === '--line') {
      const v = args[++i];
      if (v === undefined) usageError('--line requires a value');
      lineArgs.push(v);
      continue;
    }
    positionals.push(a);
  }

  // Target resolution: the LAST positional argument.
  const target = positionals[positionals.length - 1];
  if (!target) usageError('missing target');

  const kinds = new Set();
  if (stamp) kinds.add('stamp');
  if (artifactPath !== undefined) kinds.add('artifact');
  if (hashPath !== undefined) kinds.add('hash');
  if (fromPath !== undefined) kinds.add('from');
  if (lineArgs.length > 0) kinds.add('line');
  if (kinds.size > 1) usageError('content sources are mutually exclusive: --stamp/--artifact/--hash/--line/--from/stdin');

  if (!underDevloopState(target)) usageError(`target must be under .devloop/state/: ${target}`);

  try {
    let content;
    if (kinds.has('stamp')) {
      // UTC ISO-8601 YYYY-MM-DDTHH:MM:SSZ + trailing newline — byte-compatible with the
      // `date -u +%Y-%m-%dT%H:%M:%SZ` feeder it replaces.
      content = `${new Date().toISOString().slice(0, 19)}Z\n`;
    } else if (kinds.has('artifact')) {
      // Shells to `git hash-object` via execFileSync argv — never a Node-side hash, core.autocrlf
      // makes a raw byte hash disagree with git's on Windows.
      content = `artifact=${gitHashObject(artifactPath)}\n`;
    } else if (kinds.has('hash')) {
      // Bare sha1 + newline — the `.import-ack` format (drive's import-acknowledgement marker,
      // skills/drive/SKILL.md), deliberately NOT `artifact=`-prefixed so it can never satisfy the
      // --artifact stamp parse by accident.
      content = `${gitHashObject(hashPath)}\n`;
    } else if (kinds.has('from')) {
      content = fs.readFileSync(fromPath); // byte copy of the source file (drive's plan.snap copy)
    } else if (kinds.has('line')) {
      content = `${lineArgs.join('\n')}\n`; // repeatable — one arg per line, trailing newline
    } else {
      // ponytail: stdin fallback, no live call site since the skills went shell-free — kept for compatibility.
      content = fs.readFileSync(0);
    }
    atomicWrite(target, content, { once });
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
