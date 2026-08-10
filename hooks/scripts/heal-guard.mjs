#!/usr/bin/env node
// devloop heal-guard — heal-scoped readonly path guard. During an active self-heal attempt the driver
// re-runs the implementer autonomously; this PreToolUse hook freezes the SPEC + the feature's tests so the
// implementer can only change CODE to satisfy the reasoning-blind verifier — it cannot reward-hack by
// weakening a test or editing the contract. Active ONLY while `.devloop/state/heal-active` is a LIVE marker.
//
// Fail polarity is DELIBERATELY split (do NOT copy tdd-gate wholesale):
//  - SPEC freeze is git-independent → stays DENY even when git can't be read. Checked FIRST.
//  - TEST freeze is git-derived (files touched by `test(...)` commits) → FAILS OPEN when git is empty or
//    unreadable (can't confirm the frozen set → allow the code edits heal needs). This is the OPPOSITE of
//    tdd-gate's RED check, which denies on git-empty. Do not port deny-on-git-failure here.
// Everywhere else fail open (allow, no output): a false DENY only annoys (heal falls back to Edit, which
// this checks deterministically); the marker + the verifier backstop the real hacks. Node built-ins only
// (Linux/macOS/Windows); devloop requires git + node.
//
// The frozen-test scan is DELIBERATELY unbounded (no `.base` range, unlike tdd-gate/doctor-scan):
// freezing prior features' tests too is a harmless over-freeze during a heal attempt, which may only
// change CODE anyway — and the range bound traded that safety for nothing heal needs.
// ponytail: shell coverage (Bash + PowerShell) is a static verb+frozen-path co-occurrence scan
// (fail-closed over-block); a helper SCRIPT that writes a frozen path slips it — DEFERRED(Phase 6)
// mutation analysis is the backstop for that (the same capability deferred at agents/verifier.md's
// adversarial test-quality marker — they land together).
import { readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { relative } from 'node:path';
// Read-only resolver, one source of truth — see stage-guard.mjs's own
// import comment for why this one is imported rather than inlined (no shared vocabulary to
// drift-check, unlike PS_MUT_RE/DEVLOOP_WRITE_RE below).
import { resolveFeatureRoot } from '../../scripts/feature-root.mjs';

// Marker is resolved cwd-relative — deliberately: it keeps the fast path a single cheap statSync (no git
// call on the overwhelmingly common non-heal tool call), and drive arms/clears it at the same cwd the hook
// runs in (project root). Do NOT "unify" this with frozenTests()' git-toplevel base — different purpose.
const MARKER = '.devloop/state/heal-active';
const STALE_MS = 60 * 60 * 1000; // ponytail: 1h ceiling — one heal attempt (fix + a verify suite run) is
// minutes; an hour-old marker is crash residue → disarm. Upgrade: a drive-run PID/token if it ever misfires.

// A path ending in specs/<feature>/SPEC.md is a frozen SPEC. Anchored form for an exact file_path…
const SPEC_FILE_RE = /(^|\/)specs\/[^/]+\/SPEC\.md$/;
// …and an unanchored form to scan inside a shell command string.
const SPEC_CMD_RE = /specs\/[^/\s'"]+\/SPEC\.md/;

// --- directory-level freeze (the ancestor bypass) ----------------------------------------------
// The path scans match FILE paths, so `rm -rf specs/fix` or `mv tests elsewhere` carries a frozen
// file away without ever naming it. These rules close that, gated on the DESTRUCTIVE verbs only:
// widening them to MUT_RE/PS_MUT_RE would deny a `cp -r` or a redirect that harms nothing under the
// directory. `\brm\b` covers `git rm` too (same token).
const DIR_DESTRUCTIVE_RE = /\b(?:rm|mv)\b/;
const PS_DIR_DESTRUCTIVE_RE = /\b(?:Remove-Item|Move-Item)\b/i;
const isDirDestructive = (cmd) => DIR_DESTRUCTIVE_RE.test(cmd) || PS_DIR_DESTRUCTIVE_RE.test(cmd);
// An ancestor DIRECTORY of a frozen `specs/<feature>/SPEC.md`: `specs` or `specs/<feature>`, with an
// optional trailing slash. Segment-anchored (so `myspecs/fix` is out, `/abs/path/specs/fix` is in);
// the trailing lookahead keeps it off `specs/fix/SPEC.md`, the FILE reference SPEC_CMD_RE owns.
// Git-independent, like the SPEC freeze itself.
const SPEC_DIR_CMD_RE = /(?:^|[^A-Za-z0-9_.-])specs(?:\/[^/\s'";|&)]+)?\/?(?=$|[\s'";|&)])/;
// Every proper ancestor directory of a path, nearest first. A top-level file yields none: '' and
// '.' are skipped so an ordinary `rm build.log` / `rm -rf node_modules` never matches.
function ancestorsOf(p) {
  const out = [];
  let d = p;
  for (let i = d.lastIndexOf('/'); i > 0; i = d.lastIndexOf('/')) {
    d = d.slice(0, i);
    if (d && d !== '.') out.push(d);
  }
  return out;
}
// Segment-bounded: the command names `dir` or `dir/` as a whole token, never `dir/file`.
function namesDir(cmd, dir) {
  const esc = dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^A-Za-z0-9_.-])${esc}/?(?=$|[\\s'";|&)])`).test(cmd);
}
// Mutating shell verbs/redirects. Only fires when a frozen path also co-occurs (bounds false-DENY).
// The redirect alternative excludes fd-dups (`2>&1`, `>&2`, `2>&-`) and `/dev/null` targets — they
// store nothing, so `pytest tests/test_foo.py 2>&1` is a READ of the frozen test, not a write to it.
// The fd-dup branch is target-constrained (`&` + digits or `-`): `>&tests/test_foo.py` names a FILE,
// both streams land in it, and it must stay denied. A digit-prefix exclusion is rejected for the same
// reason — `2> tests/test_foo.py` truncates the frozen file. Full rationale (incl. why `>` leads the
// lookahead) at stage-guard.mjs's own MUT_RE; byte-identical with it, an identity shell-parity pins.
const MUT_RE = /(\bsed\s+-i)|(\bperl\s+-i)|(>>?(?!>|\s*&(?:[0-9]+|-)(?![\w.\/-])|\s*\/dev\/null\b))|(\btee\b)|(\bcp\b)|(\bmv\b)|(\brm\b)|(\btruncate\b)|(\bdd\b)|(\bpatch\b)|(\bgit\s+(rm|checkout|restore)\b)/;
// PowerShell's cmdlet-form equivalents — SEPARATE and case-insensitive (PowerShell is), OR'd with
// MUT_RE in isMutating(). Never folded into MUT_RE and never `/i` on it: that would newly match
// RM/CP/DD inside POSIX commands and change 80 established legs. Derived from PowerShell's own cmdlet
// set, NOT mirrored from the POSIX list — mirroring misses PS-native verbs with no POSIX analogue
// (`Out-File` is the canonical write cmdlet and carries no `>`). Byte-identical with stage-guard.mjs;
// shell-parity.test.mjs pins both the vocabulary and that identity.
const PS_MUT_RE = /\b(?:Set-Content|Add-Content|Clear-Content|Out-File|Tee-Object|Copy-Item|Move-Item|Rename-Item|Remove-Item|Export-\w+|Start-Transcript|Compress-Archive)\b|-OutFile\b/i;
// New-Item is `mkdir` AND `touch` in one, and MUT_RE deliberately excludes both. Directory creation
// must NOT open the gate: `New-Item -ItemType Directory .pytest_cache; pytest tests/test_foo.py`
// would otherwise reach the frozen-test scan and false-DENY the verifier's own run.
const NEW_ITEM_RE = /\bNew-Item\b/i;
const ITEMTYPE_DIR_RE = /-ItemType\s+Directory\b/i;
// devloop's own Node writers — byte-identical with stage-guard.mjs; see that
// file's comment for the full membership rationale (mirrors MUT_RE's writer/deleter/mover coverage,
// widened to devloop script names + node's inline-eval flags). /i is deliberate and safe here for the
// same reason as stage-guard.mjs: it matches only devloop's own script names, never a POSIX verb.
// shell-parity.test.mjs pins the vocabulary and the cross-file identity.
//
// heal-guard gets NO marker-write twin (unlike stage-guard.mjs). `heal-active` is armed by a
// deliberate ONE-CALL rewrite each attempt (the drive skill's heal loop, step 1 "Arm the guard" —
// "rewrite it fresh each attempt; its mtime is the guard's liveness signal"), with no clear-first
// idiom to protect. A twin here would deny every re-arm over crash residue and wedge the heal loop —
// the exact failure this design avoids.
//
// `\n` joins `;&|` in the excluded class: a newline separates commands exactly as `;` does, so
// without it `node --version\ngrep -e pat file` reads as one devloop write and false-DENYs.
const DEVLOOP_WRITE_RE = /\b(?:atomic-write|remove-line|untracked-sweep|archive-sweep)\.mjs\b|\bnode\b[^;&|\n]*\s(?:-e|--eval|--input-type)\b/i;
// Per OCCURRENCE, never command-globally: `New-Item -ItemType Directory .cache; New-Item tests/x.py`
// is TWO operations, and a global `-ItemType Directory` test would classify the whole command as
// directory-only and wave the file creation through. Each occurrence is judged on its own argument
// span (up to the next separator). Splitting on NEW_ITEM_RE itself keeps one literal for the verb.
function newItemWrites(cmd) {
  return cmd.split(NEW_ITEM_RE).slice(1).some((seg) => !ITEMTYPE_DIR_RE.test(seg.split(/[;&|\n]/)[0]));
}
function isMutating(cmd) {
  if (MUT_RE.test(cmd) || PS_MUT_RE.test(cmd) || DEVLOOP_WRITE_RE.test(cmd)) return true;
  return newItemWrites(cmd);
}
// Claude Code exposes PowerShell as a DISTINCT tool name (auto-enabled on Windows without Git Bash),
// carrying a Bash-identical `tool_input` — so only dispatch and vocabulary need widening.
const isShell = (tool) => tool === 'Bash' || tool === 'PowerShell';

// The CURRENT in-flight slug, or null. Its one consumer is the FR seat below (heal-guard has no slug
// of its own in a tool-call's scope). Source: the `.devloop/state/active` pointer content
// (cwd-relative, same convention as MARKER above) — NEVER a `*.base` glob, which would be wrong with
// two in-flight slugs. Absent/empty → null → the scan runs unseated at process.cwd().
function resolveActiveSlug() {
  try {
    const slug = readFileSync('.devloop/state/active', 'utf8').trim();
    return slug || null;
  } catch {
    return null;
  }
}

// Git-derived frozen test set (toplevel-relative paths). git empty/failure → empty set → tests NOT frozen.
// `top` comes from rev-parse (absolute, cwd-independent) so it matches `--name-only`'s base regardless of the
// process cwd — using process.cwd() here would silently miss when the run started from a subdirectory.
//
// FR seat: the in-flight slug's feature root, when one is
// registered, is where its HEAD/test(...) history actually lives — the main tree sits on the
// default branch with no such history in worktree mode. No active pointer, or its slug resolves
// in-tree → seat stays `undefined` (execFileSync defaults to process.cwd(), byte-identical to the
// pre-slice-6 unseated calls). `ambiguous` (a `.devloop/worktrees/<slug>` dir that exists but isn't
// a registered git worktree) → `{ ambiguous: true }` and NO git call — the caller denies rather
// than reading this as the ordinary "git failed" fail-open case (FR ambiguous → gates DENY,
// polarity pinned, not implied — do not let this collide with the header's fail-open TEST-freeze
// polarity, which governs ordinary git failures, not FR ambiguity).
function frozenTests() {
  const activeSlug = resolveActiveSlug();
  let seat;
  if (activeSlug) {
    const fr = resolveFeatureRoot(activeSlug);
    if (fr.state === 'ambiguous') return { top: '', set: new Set(), ambiguous: true };
    seat = fr.root;
  }
  try {
    // stdio stderr:'ignore' keeps the fail-open path SILENT (honors the header contract) — git still
    // throws on a non-repo/empty log, caught below; we just don't leak its `fatal:` to the user.
    const io = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], cwd: seat };
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], io).trim();
    // Unbounded by design (see the header): every `test(...)` commit in history, not `<base>..HEAD`.
    const out = execFileSync('git', ['log', '--name-only', '--format=', '--grep=^test('], io);
    const set = new Set();
    for (const line of out.split('\n')) { const f = line.trim(); if (f) set.add(f); }
    return { top, set };
  } catch {
    return { top: '', set: new Set() };
  }
}

function deny(what) {
  const reason = `devloop heal-guard: ${what} is frozen during the self-heal loop — the implementer may only ` +
    `change CODE to make failing tests pass, never weaken a test or edit the SPEC. If the fix truly needs a ` +
    `test/SPEC change, that is a human decision: stop and surface it (see specs/<slug>/VERIFY.md).`;
  // Print the decision JSON then fall off the end (no process.exit, which can truncate stdout on some
  // platforms); the decision rides in stdout, exit code stays 0.
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
}

// The fail-closed override: an ambiguous feature root means the frozen test set can't be
// confirmed at all, which is a different (and worse) condition than the ordinary git-empty fail-open
// case — a distinct reason, not deny('the frozen test set'), so it reads as what it is.
function denyAmbiguous() {
  const reason = 'devloop heal-guard: the feature root is ambiguous — a .devloop/worktrees/<slug> ' +
    'directory exists but is not a registered git worktree, so the frozen test set cannot be ' +
    'confirmed. This call is denied until the worktree state is resolved (a human decision).';
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
}

function main() {
  // Fast path: guard inactive unless the marker exists AND is fresh → allow (silent). Cheap statSync keeps
  // the hook near-free on the overwhelmingly common non-heal tool call.
  try {
    if (Date.now() - statSync(MARKER).mtimeMs > STALE_MS) return;
  } catch {
    return; // no marker → not healing → allow
  }

  let tool, input;
  try {
    const p = JSON.parse(readFileSync(0, 'utf8'));
    tool = p?.tool_name ?? '';
    input = p?.tool_input ?? {};
  } catch {
    return; // unreadable/malformed → allow
  }

  // Separators normalized on BOTH channels — PowerShell writes `specs\f\SPEC.md` on the very platform
  // that makes it the default shell. stage-guard.mjs normalizes its own two channels the same way;
  // leaving this one raw would make heal-guard's two channels disagree about the same path.
  if (tool === 'Edit' || tool === 'Write') {
    const fp = (input?.file_path ?? '').replace(/\\/g, '/');
    if (!fp) return;
    if (SPEC_FILE_RE.test(fp)) return deny('the SPEC');   // SPEC first — git-independent
    const { top, set, ambiguous } = frozenTests();
    if (ambiguous) return denyAmbiguous();
    // `top` (the FR toplevel once frozenTests() reseats it) is what makes an FR-side absolute
    // file_path relativize to the same frozen-set key a main-root path would — no separate
    // relativization needed here beyond frozenTests()'s own seat.
    if (top && set.has(relative(top, fp))) return deny('that test file');
    return;
  }

  if (isShell(tool)) {
    const cmd = (input?.command ?? '').replace(/\\/g, '/');
    if (!cmd || !isMutating(cmd)) return;                 // no mutating verb → allow (reads, test runs, commits)
    if (SPEC_CMD_RE.test(cmd)) return deny('the SPEC');   // SPEC first — git-independent
    const dirOp = isDirDestructive(cmd);
    // Directory-level SPEC freeze — git-independent too, so it sits beside the file-level one.
    if (dirOp && SPEC_DIR_CMD_RE.test(cmd)) return deny('the SPEC\'s directory');
    const { set, ambiguous } = frozenTests();
    if (ambiguous) return denyAmbiguous();
    for (const f of set) {
      const base = f.slice(f.lastIndexOf('/') + 1);
      if (cmd.includes(f) || (base && cmd.includes(base))) return deny('that test file');
    }
    if (dirOp) {
      for (const f of set) {
        for (const d of ancestorsOf(f)) if (namesDir(cmd, d)) return deny(`everything under ${d}/`);
      }
    }
    return;
  }

  // Any other tool → allow.
}

main();
