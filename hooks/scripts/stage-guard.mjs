#!/usr/bin/env node
// devloop stage-guard — stage-scoped write-policy guard. Each pipeline stage owns a narrow write
// contract that until now lived only as prose in the skill/agent markdown: verify and review are
// read-only stages that write exactly their own artifact, implement may not touch the SPEC/PLAN it
// is being graded against, and ship may only push a verified feature from a feature branch. This
// PreToolUse hook makes those mechanical. Active ONLY while `.devloop/state/stage-active` is a LIVE
// marker holding two lines: `<stage>\n<slug>`.
//
// Threat model: model DRIFT, not an adversary. An armed agent still has a shell and can delete the
// marker (the sanctioned clear is a DELETE — `scripts/state-clear.mjs`), then write. That residual
// is deliberate — see the marker rule below. What the guard removes is the one-step accidental
// violation, which is what actually happens; the reasoning-blind verifier and drive's
// marker/artifact hash check backstop the rest.
//
// The marker is DELETABLE but never REWRITABLE. Deleting ends the stage honestly; rewriting the
// stage line silently swaps the entire policy (write `ship` while doing implement work), which is
// self-granting. So each skill ARMS in two shell calls — `state-clear.mjs <marker>` then
// `atomic-write.mjs --line <stage> --line <slug> <marker>` (verify/SKILL.md step 3 and its twins) —
// because the second call is a rewrite and would be denied under a stale marker. Arming as one
// call would leave a stage unable to arm and, worse, running under the CRASHED stage's policy.
//
// Fail polarity, deliberately split (mirrors heal-guard.mjs:7-11):
//  - Exact-path Edit/Write denials are git-independent → they fire even outside a repo.
//  - The frozen-test scan and ship's default-branch check are git-derived → they FAIL OPEN.
//  - Ship's VERIFY.md verdict read FAILS CLOSED (absent/unreadable/not-PASS → deny), matching the
//    ship skill's own "gate on the verdict — hard, fail-closed" posture.
// Everywhere else fail open (allow, silent). Node built-ins only; devloop requires git + node.
import { readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
// Read-only resolver, one source of truth — hooks and scripts ship in
// one plugin tree, so a plain relative import is the reuse move over inlining a copy. Unlike
// DEVLOOP_WRITE_RE/PS_MUT_RE (byte-identical STANDALONE copies across stage-guard.mjs/heal-guard.mjs,
// pinned by shell-parity.test.mjs), feature-root.mjs carries no vocabulary that needs cross-file
// drift-checking — it's a single function with a single home.
import { resolveFeatureRoot } from '../../scripts/feature-root.mjs';

const MARKER = '.devloop/state/stage-active';
// ponytail: 1h ceiling. NOTE the tradeoff is the INVERSE of heal-guard's: a heal attempt is minutes
// and re-arms fresh each time, whereas a stage marker is never refreshed mid-stage and implement can
// legitimately run past an hour. So this trades late-stage coverage for crash-residue recovery —
// accepted for a drift net. Upgrade path: refresh the marker's mtime from the skill if the gap bites.
const STALE_MS = 60 * 60 * 1000;

// Mutating shell verbs/redirects — same set as heal-guard.mjs. This is a GATE: a command with
// no mutating verb is allowed unread, so plain reads and the verifier's own test run never trip the
// path scans below. Dropping this gate denies `cat specs/<slug>/SPEC.md` and `pytest tests/x.py`.
// The redirect alternative EXCLUDES the two targets that store nothing — an fd-dup (`2>&1`, `>&2`)
// and `/dev/null` — because a bare `(>>?)` matched the `>` inside them and false-DENIED plain READS
// of a guarded path (`cat .devloop/state/stage-active 2>/dev/null || echo ABSENT`). A blanket
// digit-prefix exclusion (`(?<!\d)>`) is WRONG and deliberately rejected: `2> <guarded path>` writes
// stderr INTO the file and must stay denied — only the TARGET decides, never the fd number.
// The leading `>` in the lookahead is load-bearing: `>>?` backtracks to a single `>` and re-tests the
// lookahead against the second one, so without it `>> /dev/null` still counted as a write.
// The fd-dup branch is TARGET-CONSTRAINED (`&` + digits or `-`, terminated) for the same reason the
// digit prefix is rejected: bash's `>&word` sends BOTH streams to a FILE named word, so a bare `\s*&`
// exempted `echo bad >&specs/f/SPEC.md` — a real, live-verified write straight through this gate.
const MUT_RE = /(\bsed\s+-i)|(\bperl\s+-i)|(>>?(?!>|\s*&(?:[0-9]+|-)(?![\w.\/-])|\s*\/dev\/null\b))|(\btee\b)|(\bcp\b)|(\bmv\b)|(\brm\b)|(\btruncate\b)|(\bdd\b)|(\bpatch\b)|(\bgit\s+(rm|checkout|restore)\b)/;
// Writes INTO a path (excludes `rm`, the one allowed marker operation). Same redirect exclusion as
// MUT_RE above — a read of the marker carrying `2>&1` is not a rewrite of it, but `>&<marker>` is.
const MARKER_WRITE_RE = /(>>?(?!>|\s*&(?:[0-9]+|-)(?![\w.\/-])|\s*\/dev\/null\b))|(\bsed\s+-i)|(\btee\b)|(\bcp\b)|(\bmv\b)|(\bpatch\b)|(\btruncate\b)|(\bdd\b)/;
// PowerShell's cmdlet-form equivalents — SEPARATE and case-insensitive (PowerShell is), OR'd with the
// POSIX sets below. Never folded in and never `/i` on the POSIX regexes: that would newly match
// RM/CP/DD inside POSIX commands and change 80 established legs. Derived from PowerShell's own cmdlet
// set, NOT mirrored from the POSIX list — mirroring misses PS-native verbs with no POSIX analogue
// (`Out-File` is the canonical write cmdlet and carries no `>`). PS_MUT_RE is byte-identical with
// heal-guard.mjs; shell-parity.test.mjs pins the vocabulary and that identity.
const PS_MUT_RE = /\b(?:Set-Content|Add-Content|Clear-Content|Out-File|Tee-Object|Copy-Item|Move-Item|Rename-Item|Remove-Item|Export-\w+|Start-Transcript|Compress-Archive)\b|-OutFile\b/i;
// Marker-write twin. `Remove-Item` is deliberately ABSENT — mirroring MARKER_WRITE_RE's `rm`
// exclusion, because the sanctioned marker clear IS a delete and denying it breaks every skill's exit
// and arm. `New-Item` IS here (unconditionally, unlike in isMutating): co-occurrence with the marker
// path makes it unambiguous, and `New-Item -Force` truncates an existing file.
const PS_MARKER_WRITE_RE = /\b(?:Set-Content|Add-Content|Clear-Content|Out-File|Tee-Object|Copy-Item|Move-Item|Rename-Item|New-Item|Export-\w+|Start-Transcript|Compress-Archive)\b|-OutFile\b/i;
// New-Item is `mkdir` AND `touch` in one, and MUT_RE deliberately excludes both. Directory creation
// must NOT open the gate: `New-Item -ItemType Directory .pytest_cache; pytest tests/test_foo.py`
// would otherwise reach the frozen-test scan and false-DENY the verifier's own run.
const NEW_ITEM_RE = /\bNew-Item\b/i;
const ITEMTYPE_DIR_RE = /-ItemType\s+Directory\b/i;
// devloop's own Node writers. De-shelling the skill/agent prose routes mutation through
// these scripts, where MUT_RE/PS_MUT_RE — shell-verb scans — can't see it: `node …/atomic-write.mjs
// specs/f/SPEC.md --stamp` passes both unread. /i IS deliberate here, unlike the POSIX-regex ban above:
// it matches only devloop's own script names, never a POSIX verb, so it cannot regress an established
// POSIX leg; Windows filesystems also resolve case-insensitively. Byte-identical with heal-guard.mjs;
// shell-parity.test.mjs pins the vocabulary and that identity, owned by the test as its own literal.
// Members: the four file writers/deleters/movers (atomic-write, remove-line, untracked-sweep,
// archive-sweep — mirrors MUT_RE's writer/deleter/mover coverage) + node's inline-eval flags
// (-e/--eval/--input-type — the real hole: `node -e "fs.writeFileSync(…)"` carries no script filename
// to match, and --input-type implies eval too since it's only meaningful alongside -e/stdin).
// NOT members (git-channel or read-only — co-occurrence with them is never a mutation signal here):
// state-clear.mjs (its CLI scopes to .devloop/state/ only, so it can never reach a specs/ or test
// path this scan protects; excluded to mirror MARKER_WRITE_RE's own `rm` exclusion below, kept out of
// this general scan too rather than split), section-match.mjs/hash-match.mjs (read-only — membership
// would false-classify review's own INTENT.md directive check as a mutation and deny it),
// commit-if-staged.mjs/branch-start.mjs/spike-worktree.mjs (git-channel — mirrors MUT_RE omitting `git
// commit`/`git switch`; commit enforcement is tdd-gate's), shell-free.mjs and the other lints
// (read-only).
// `\n` joins `;&|` in the excluded class: a newline separates commands exactly as `;` does, so
// without it `node --version\ngrep -e pat file` reads as one devloop write and false-DENYs.
const DEVLOOP_WRITE_RE = /\b(?:atomic-write|remove-line|untracked-sweep|archive-sweep)\.mjs\b|\bnode\b[^;&|\n]*\s(?:-e|--eval|--input-type)\b/i;
// Per OCCURRENCE, never command-globally: `New-Item -ItemType Directory .cache; New-Item specs/f/x.md`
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
// Marker-write twin (stage-guard ONLY; heal-guard gets no twin, see heal-guard.mjs). atomic-write
// is the one devloop writer that can target the marker path directly (`--line <stage>`/`--line <slug>`
// content sources), and node's inline-eval flags are the script-less route to the same rewrite
// (`node -e "fs.writeFileSync('.devloop/state/stage-active','ship\nf')"` names no writer script).
// EXCLUDED, mirroring PS_MARKER_WRITE_RE's `Remove-Item`/MARKER_WRITE_RE's `rm`:
//  - state-clear.mjs — the sanctioned two-call clear-then-arm needs its clear call to stay a
//    non-denied delete, or no guarded stage could ever exit.
//  - remove-line.mjs — delete-shaped, and on THIS file it can only disarm: the marker is
//    `<stage>\n<slug>`, so dropping either line leaves one line, which readMarker() rejects as
//    malformed (absent). It cannot substitute a stage line, so it reaches no outcome the sanctioned
//    delete doesn't already permit. (It stays a DEVLOOP_WRITE_RE member — that scan protects
//    ordinary files, where it genuinely rewrites.)
const DEVLOOP_MARKER_WRITE_RE = /\batomic-write\.mjs\b|\bnode\b[^;&|\n]*\s(?:-e|--eval|--input-type)\b/i;
const isMarkerWrite = (cmd) => MARKER_WRITE_RE.test(cmd) || PS_MARKER_WRITE_RE.test(cmd) || DEVLOOP_MARKER_WRITE_RE.test(cmd);
// Claude Code exposes PowerShell as a DISTINCT tool name (auto-enabled on Windows without Git Bash),
// carrying a Bash-identical `tool_input` — so only dispatch and vocabulary need widening.
const isShell = (tool) => tool === 'Bash' || tool === 'PowerShell';

// A file_path is a devloop spec artifact iff it ends `specs/<slug>/<file>` with `specs` a whole
// path segment. Anchored, because the real Edit/Write tools pass ABSOLUTE paths and the hook's cwd
// need not be the git toplevel — string equality against a relative literal would never fire.
// The segment anchor is what keeps `src/myspecs/x.js` out; the two-segment tail keeps
// `docs/specs/notes.md` out.
const SPECS_FILE_RE = /(?:^|\/)specs\/([^/]+)\/([^/]+)$/;
// Same shape, scanning inside a command string. Global: EVERY occurrence is checked for membership,
// so a mixed command (`… >> allowed.md; sed -i … denied.md`) denies on the denied one.
const SPECS_CMD_RE = /(?:^|[^A-Za-z0-9_.-])specs\/([^/\s'"]+)\/([^\s'";|&)]+)/g;

// --- directory-level freeze (the ancestor bypass) ----------------------------------------------
// The scans above match FILE paths, so `rm -rf specs/f` or `mv tests elsewhere` carries a frozen
// file away without ever naming it. These rules close that, gated on the DESTRUCTIVE verbs only:
// widening them to MUT_RE/PS_MUT_RE would deny a `cp -r` or a redirect that harms nothing under
// the directory. `\brm\b` covers `git rm` too (same token).
const DIR_DESTRUCTIVE_RE = /\b(?:rm|mv)\b/;
const PS_DIR_DESTRUCTIVE_RE = /\b(?:Remove-Item|Move-Item)\b/i;
const isDirDestructive = (cmd) => DIR_DESTRUCTIVE_RE.test(cmd) || PS_DIR_DESTRUCTIVE_RE.test(cmd);
// An ancestor DIRECTORY of a frozen `specs/<slug>/<file>`: `specs` or `specs/<slug>`, with an
// optional trailing slash. Same leading-segment anchor as SPECS_CMD_RE (so `myspecs/f` is out,
// `/abs/path/specs/f` is in). The trailing lookahead is what keeps this off `specs/f/SPEC.md` —
// a FILE reference, already owned by the scan above.
const SPECS_DIR_CMD_RE = /(?:^|[^A-Za-z0-9_.-])specs(?:\/[^/\s'";|&)]+)?\/?(?=$|[\s'";|&)])/;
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

// Per-stage allowed set, as `<slug>/<file>` keys. Stages absent from this map own no specs/ rules.
const ALLOWED_SPECS = {
  verify: (slug) => [`${slug}/VERIFY.md`],
  review: (slug) => [`${slug}/REVIEW.md`, `${slug}/ASSUMPTIONS.md`],
  implement: () => [], // implement reads specs/, never writes it
};
// Stages where a write outside specs/ is also forbidden — the read-only stages.
const READONLY_STAGES = new Set(['verify', 'review']);
const KNOWN_STAGES = new Set(['verify', 'review', 'implement', 'ship']);

function deny(what, instead) {
  // Deliberately never prints the disarm command: this reason is delivered to the model that was
  // just denied, and a guard that teaches its own bypass only stops agents that were not trying.
  // A genuinely stale marker is cleared by drive at entry or by the staleness ceiling; failing
  // both, it is the user's to resolve (documented in docs/USAGE.md Troubleshooting).
  const reason = `devloop stage-guard: ${what} ${instead}`;
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
}

// Live marker → {stage, slug}, else null. Malformed (not two non-empty lines) counts as absent.
function readMarker() {
  try {
    if (Date.now() - statSync(MARKER).mtimeMs > STALE_MS) return null;
  } catch {
    return null;
  }
  try {
    const [stage, slug] = readFileSync(MARKER, 'utf8').split('\n').map((l) => l.trim());
    if (!stage || !slug) return null;
    return { stage, slug };
  } catch {
    return null;
  }
}

function isMarkerPath(p) {
  return typeof p === 'string' && p.replace(/\\/g, '/').endsWith(MARKER);
}

// --- git-derived helpers (both FAIL OPEN) -----------------------------------------------------

// Range-bound the frozen-test scan to this feature's branch point when `.base` is recorded.
// Absent/invalid → unbounded scan, the same safe over-freeze as before. `.base` itself is always
// main-root state (D1 — machine state never moves); `seat` only bounds the cat-file existence
// check, mirroring doctor-scan.mjs's resolveBaseRange(stateCwd, gitCwd, slug) split.
function baseRange(slug, seat) {
  try {
    const raw = readFileSync(`.devloop/state/${slug}.base`, 'utf8').trim();
    if (!/^[0-9a-f]{40}$/.test(raw)) return null;
    execFileSync('git', ['cat-file', '-e', `${raw}^{commit}`], { cwd: seat, stdio: ['ignore', 'pipe', 'ignore'] });
    return `${raw}..HEAD`;
  } catch {
    return null;
  }
}

// Files touched by `test(...)` commits. Empty set on any git failure → tests not frozen (fail open).
// `seat`: the feature root — a registered worktree in worktree mode, else `undefined`
// (execFileSync defaults to process.cwd(), byte-identical to the pre-slice-6 unseated calls). The
// in-tree main tree has no such history in worktree mode, so an unseated scan there would wrongly
// see an empty frozen set.
function frozenTests(slug, seat) {
  try {
    const io = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], cwd: seat };
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], io).trim();
    const range = baseRange(slug, seat);
    const args = range
      ? ['log', range, '--name-only', '--format=', '--grep=^test(']
      : ['log', '--name-only', '--format=', '--grep=^test('];
    const set = new Set();
    for (const line of execFileSync('git', args, io).split('\n')) {
      const f = line.trim();
      if (f) set.add(f);
    }
    return { top, set };
  } catch {
    return { top: '', set: new Set() };
  }
}

// True only when the current branch is confidently the default one. Unresolvable → false (allow).
// `seat`: the FEATURE's branch lives at the feature root in worktree mode, not the user's checkout
// — `undefined` seats at process.cwd(), the in-tree identity path.
function onDefaultBranch(seat) {
  try {
    const io = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], cwd: seat };
    const current = execFileSync('git', ['branch', '--show-current'], io).trim();
    const ref = execFileSync('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], io).trim();
    const def = ref.replace(/^origin\//, '');
    return Boolean(current && def && current === def);
  } catch {
    return false;
  }
}

// --- ship's verdict gate (FAILS CLOSED) -------------------------------------------------------

// Mirrors the ship skill's own read: a `stage=impl` header, and `## Verdict` PASS. The verdict is
// the first non-empty line UNDER the heading — never a substring search, because a FAIL VERIFY.md
// legitimately contains `PASS` cells in its trace-matrix rows. `seat`: the FR (or process.cwd() in
// in-tree mode) — worktree mode's VERIFY.md lives at the FR, never the main tree (D1).
function verifiedPass(slug, seat) {
  let text;
  try {
    text = readFileSync(join(seat, 'specs', slug, 'VERIFY.md'), 'utf8');
  } catch {
    return { ok: false, why: `no specs/${slug}/VERIFY.md` };
  }
  if (!/^#\s+Verify:.*\(stage=impl\)/m.test(text)) {
    return { ok: false, why: `specs/${slug}/VERIFY.md is not a stage=impl verdict` };
  }
  const lines = text.split('\n');
  const at = lines.findIndex((l) => /^##\s+Verdict\s*$/.test(l));
  if (at < 0) return { ok: false, why: `specs/${slug}/VERIFY.md has no ## Verdict section` };
  let verdict = '';
  for (let i = at + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t) { verdict = t; break; }
  }
  verdict = verdict.replace(/^\*+|\*+$/g, '').trim();
  return verdict === 'PASS'
    ? { ok: true }
    : { ok: false, why: `the verify verdict is ${verdict || 'empty'}, not PASS` };
}

// --- policy ------------------------------------------------------------------------------------

// Classify a `specs/<slug>/<file>` reference against the stage's allowed set.
// Returns a deny subject, or null when permitted.
function specsViolation(stage, slug, refSlug, refFile) {
  const allowedFor = ALLOWED_SPECS[stage];
  if (!allowedFor) return null; // ship: no specs/ freeze (its archive sweep moves spec files)
  return allowedFor(slug).includes(`${refSlug}/${refFile}`)
    ? null
    : `specs/${refSlug}/${refFile}`;
}

function owns(stage, slug) {
  const allowed = ALLOWED_SPECS[stage]?.(slug) ?? [];
  return allowed.length ? `the ${stage} stage writes only ${allowed.map((a) => `specs/${a}`).join(' and ')}` : `the ${stage} stage writes no files under specs/`;
}

// The marker cases are handled in main() (they apply under unknown stages too), so both handlers
// below see only non-marker paths.
function checkEditWrite(stage, slug, filePath) {
  if (!filePath) return;
  const m = SPECS_FILE_RE.exec(filePath.replace(/\\/g, '/'));
  if (m) {
    const bad = specsViolation(stage, slug, m[1], m[2]);
    if (bad) return deny(bad, `is not this stage's to write — ${owns(stage, slug)}`);
    return;
  }
  if (READONLY_STAGES.has(stage)) {
    return deny(filePath, `is outside the ${stage} stage's contract — ${stage} grades and reports, it does not edit`);
  }
}

function checkShell(stage, slug, cmd) {
  if (!cmd) return;

  // Ship's git-safety rows. NOT behind the mutating-verb gate: `git push` matches no mutating verb.
  // Git syntax is shell-independent, so these rows work unchanged under PowerShell. `(?:-C\s+\S+\s+)?`
  // widens push/rebase to their `git -C <FR> …` seat form (D3.3 — the main session's own git-channel
  // seat for a worktree-mode ship) without loosening the verb match itself: `git -C <dir> push` and
  // `git push` both fire, `git checkout` (no push/rebase token) still does not.
  if (stage === 'ship') {
    const isPush = /\bgit\s+(?:-C\s+\S+\s+)?push\b/.test(cmd);
    const isPrCreate = /\bgh\s+pr\s+create\b/.test(cmd);
    // The force flags are bound to the PUSH token and may not cross a command separator: a
    // whole-command scan wrongly refused ship's own documented chains, where the `-f` belongs to
    // the NEXT command (`git push … && gh pr create -f`, `… && git worktree remove -f <FR>`).
    // \n is a separator too (same class as DEVLOOP_WRITE_RE's newline fix).
    if (/\bgit\s+(?:-C\s+\S+\s+)?push\b[^;&|\n]*?(?:--force\b|--force-with-lease\b|\s-f\b)/.test(cmd)) {
      return deny('a force push', 'is never devloop\'s to make — the PR is the human checkpoint');
    }
    if (/\bgit\s+(?:-C\s+\S+\s+)?rebase\b/.test(cmd)) {
      return deny('an autonomous rebase', 'is never devloop\'s to make — surface the divergence instead');
    }
    if (/\bgh\s+pr\s+merge\b/.test(cmd)) {
      return deny('merging the PR', 'is the human\'s decision — ship opens it and stops');
    }
    if (isPush || isPrCreate) {
      // The VERIFY read + branch check must seat at the feature root, never the main tree
      // (a worktree-mode ship pushes from the FR, and the main tree sits on the default branch with
      // no VERIFY.md of its own). Ambiguous FR (D1's unregistered-dir state) → DENY, fail-closed —
      // never silently grade cwd as if it were the feature tree.
      const fr = resolveFeatureRoot(slug);
      if (fr.state === 'ambiguous') {
        return deny('publishing this branch', `needs a resolvable feature root — .devloop/worktrees/${slug} exists but is not a registered git worktree`);
      }
      const v = verifiedPass(slug, fr.root);
      if (!v.ok) return deny('publishing this branch', `needs a passing verify first — ${v.why}`);
      if (onDefaultBranch(fr.root)) {
        return deny('publishing from the default branch', 'is refused — move the work to a feature branch');
      }
    }
    return; // ship owns no specs/ freeze
  }

  // Everything below is a co-occurrence scan: no mutating verb → allow unread.
  if (!isMutating(cmd)) return;

  for (const m of cmd.matchAll(SPECS_CMD_RE)) {
    const bad = specsViolation(stage, slug, m[1], m[2]);
    if (bad) return deny(bad, `is not this stage's to write — ${owns(stage, slug)}`);
  }

  // Directory-level freeze. Ship already returned above (its archive sweep moves spec dirs); every
  // remaining stage with a specs/ contract owns at most single FILES there, so removing or moving
  // the directory itself always carries away something that stage may not touch.
  const dirOp = isDirDestructive(cmd);
  if (dirOp && ALLOWED_SPECS[stage] && SPECS_DIR_CMD_RE.test(cmd)) {
    return deny('removing or moving a specs/ directory', `is not this stage's to do — ${owns(stage, slug)}`);
  }

  // Frozen tests: verify only. review never runs tests, and implement legitimately writes them.
  if (stage === 'verify') {
    // The test-freezing evidence lives at the feature root in worktree mode (its own HEAD,
    // its own test(...) history) — ambiguous FR denies rather than silently reading an empty
    // (wrongly-permissive) frozen set at the main tree.
    const fr = resolveFeatureRoot(slug);
    if (fr.state === 'ambiguous') {
      return deny('this command', `cannot be evidence-checked against the frozen test set — .devloop/worktrees/${slug} exists but is not a registered git worktree`);
    }
    const { top, set } = frozenTests(slug, fr.root);
    if (!top) return;
    for (const f of set) {
      const base = f.slice(f.lastIndexOf('/') + 1);
      if (cmd.includes(f) || (base && cmd.includes(base))) {
        return deny(`the test file ${f}`, 'is evidence the verify stage grades against — it cannot be edited while grading');
      }
    }
    if (dirOp) {
      for (const f of set) {
        for (const d of ancestorsOf(f)) {
          if (namesDir(cmd, d)) {
            return deny(`the directory ${d}/`, 'holds tests the verify stage grades against — it cannot be removed or moved while grading');
          }
        }
      }
    }
  }
}

function main() {
  const marker = readMarker();
  if (!marker) return; // not in a guarded stage → allow, silently

  let tool, input;
  try {
    const payload = JSON.parse(readFileSync(0, 'utf8'));
    tool = payload?.tool_name ?? '';
    input = payload?.tool_input ?? {};
  } catch {
    return; // unreadable/malformed → allow
  }

  const { stage, slug } = marker;

  // Separators normalized ONCE here, not per-scan: every consumer below (marker, specs, frozen-test)
  // shares it. Per-scan normalization is what left the frozen-test scans forward-slash-only.
  // `Set-Content .devloop\state\stage-active` is idiomatic PowerShell on the platform that makes it
  // the default shell. Scan-only — never the command that runs.
  const cmd = (input?.command ?? '').replace(/\\/g, '/');

  // Marker protection applies even under an unrecognized stage; the write policy does not.
  if ((tool === 'Edit' || tool === 'Write') && isMarkerPath(input?.file_path)) {
    return deny('the stage marker', 'records which stage is running — it may be ended, never rewritten');
  }
  if (isShell(tool) && cmd.includes(MARKER) && isMarkerWrite(cmd)) {
    return deny('the stage marker', 'records which stage is running — it may be ended, never rewritten');
  }
  if (!KNOWN_STAGES.has(stage)) return; // forward-compat: unknown stage → no write policy

  // Exact tool-name dispatch (via isShell), not the hooks.json matcher, which also matches
  // TodoWrite/NotebookEdit.
  if (tool === 'Edit' || tool === 'Write') return checkEditWrite(stage, slug, input?.file_path ?? '');
  if (isShell(tool)) return checkShell(stage, slug, cmd);
  // Any other tool → allow.
}

main();
