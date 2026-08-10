#!/usr/bin/env node
// devloop TDD gate — the tag-aware blocking-hook layer of the TDD defense-in-depth
// (see docs/ARCHITECTURE.md, "TDD gate = defense in depth").
// PreToolUse/Bash hook: DENY a `git commit` that skips RED. FAILS OPEN — emit `deny` ONLY on a
// positively-confirmed violation; allow (exit 0, no output) on any uncertainty. A false deny would
// block legitimate/non-devloop commits — worse than a miss, which the reasoning-blind verifier's
// TDD-commit check still backstops before ship. Node built-ins only (no npm packages, no external
// JSON tool, no POSIX shell) so it runs the same on Linux/macOS/Windows; devloop requires `git` and
// `node`.
//
// baseRef-bounded git-log range: when `.devloop/state/<slug>.base` exists and resolves
// to a valid commit, the RED check below scans `<base>..HEAD` only — a stale test(<scope>) from a
// prior shipped feature (before the branch point) can no longer satisfy it. Absent/invalid `.base`
// (standalone hook run, pre-slice state, or a base sha that no longer resolves to a commit) falls
// back to the prior unbounded scan (fail-open, never a false deny). Twin of verifier.md:15 /
// heal-guard.mjs:16 — same one-shot `.base` file; each consumer resolves its own slug independently
// (here: the scope's own repo-wide exactly-one PLAN sweep below; heal-guard has none, so it reads the
// `.devloop/state/active` pointer instead).
//
// Feature-root (FR) seat: the PLAN sweep and the RED-check
// git log must run where the resolved task's own specs/ and history actually live. Three sources,
// tried in order, each falling through to the next on zero scope hits (never guessing):
//   1. `--root <dir>` on a commit-if-staged.mjs call (D3.3's main-session channel — the orchestrator's
//      own shell never `cd`s, so it names its seat explicitly). Trusted literally: a bad/stale value
//      simply fails its own git calls, which the RED check already treats as a confirmed violation.
//   2. `.devloop/state/active`'s slug, seated at ITS feature root (the D3.2 agent-seat's usual case —
//      the in-flight feature's own worktree, when one is registered).
//   3. Fallback: today's main-root sweep PLUS every registered `.devloop/worktrees/*/specs/*/PLAN.md`,
//      same-slug deduped with the FR copy winning (a keep-mode revision cycle has the merged PLAN on
//      the default branch AND in the FR — without this, hits.length !== 1 fails open, defeating the
//      RED check entirely for that scope).
// Whichever source resolves the sole [tdd] hit, the RED-check evidence (`.base` cat-file + git log)
// reseats at THAT task's own feature root — resolved fresh via resolveFeatureRoot(hits[0].slug),
// independent of how the hit was found. Ambiguous (D1's unregistered-worktree-dir state) → DENY:
// RED cannot be confirmed at a root that isn't real, and staying fail-open there would let an FR-side
// violation sail through silently (the exact gap the D1 "never guess" rule exists to close).
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { resolveFeatureRoot } from '../../scripts/feature-root.mjs';

// Read + parse the tool call. Unreadable stdin / malformed JSON → fail open (allow). Synchronous read
// of fd 0 (not async data events, which could exit before the JSON arrives) mirrors the shell's $(cat).
let command;
try {
  command = JSON.parse(readFileSync(0, 'utf8'))?.tool_input?.command ?? '';
} catch {
  process.exit(0);
}

// Fast path FIRST: not a `git commit`, and not the commit-if-staged.mjs helper
// → allow before touching git/fs (matcher fires every Bash call). Without this widening, a commit
// made through the helper is a blind spot: `commit-if-staged.mjs --path src/x.js -m "feat(x): impl"`
// would exit here and never reach the RED check below. The helper carries `-m "<subject>"` in its own
// argv (commit-if-staged.mjs:6-10, load-bearing by design) — the existing subject parse two lines down
// reads it unmodified, so no duplicate parse is needed. `git -C <FR> commit …` deliberately does NOT
// widen this: it doesn't contain the literal substring `git commit` (D3.3 — no sanctioned flow uses
// that shape; the verifier's TDD-commit check backstops the gap).
const COMMIT_HELPER_RE = /\bcommit-if-staged\.mjs\b/i;
const isHelperCommit = COMMIT_HELPER_RE.test(command);
if (!command.includes('git commit') && !isHelperCommit) process.exit(0);

// Parse the subject: first -m/-am/--message value, its FIRST line, anchored at the type position.
// Anchoring at the subject start means a feat(x): mention inside another commit's body cannot fire.
// No parseable literal -m value (-F file / editor / --amend without -m / a $(…)-substituted subject
// like `-m "$(cat <<EOF …)"`) → fail open. The implementer commits TDD steps with a literal -m subject
// (agents/implementer.md) so this gate can read it; a heredoc subject is a fail-open miss (the
// verifier's TDD-commit check backstops it).
const m = command.match(/(^|\s)(-[A-Za-z]*m|--message)(=|\s+)"([^"]*)"/) ||
          command.match(/(^|\s)(-[A-Za-z]*m|--message)(=|\s+)'([^']*)'/);
if (!m) process.exit(0);
const subject = m[4].split('\n')[0]; // first line only — body lines never gate

const fm = subject.match(/^feat\(([A-Za-z0-9_-]+)\):/);
if (!fm) process.exit(0);
const scope = fm[1];

// `--root <dir>` on the commit-if-staged.mjs helper (D3.3's main-session FR channel) — order-
// independent alongside --path/-m (commit-if-staged.mjs's own parseArgs has no positional order
// requirement). Only meaningful alongside the helper; a bare `git commit` never carries it.
let explicitRoot = null;
if (isHelperCommit) {
  const rm = command.match(/--root\s+"([^"]*)"/) ||
             command.match(/--root\s+'([^']*)'/) ||
             command.match(/--root\s+(\S+)/);
  if (rm) explicitRoot = rm[1];
}

// PLAN lookup: the scope must resolve to EXACTLY ONE task, and it must be [tdd]. Scope tokens are NOT
// unique across features — multiple / mixed tdd+standard / absent → allow (ambiguous, never a false deny).
// Unreadable specs/ or PLAN → treated as no hit → fail open below.
const needle = 'scope=`' + scope + '`';

// Sweeps `<root>/specs/*/PLAN.md` for the needle. Each hit records only `slug`/`line` — the
// RED-check evidence seat below (`evidenceFR`, resolveFeatureRoot(hits[0].slug)) is ALWAYS
// re-derived fresh from the resolved slug, never reused from wherever the hit was found, so a
// per-hit `root` field here would be dead weight (confirmed: no consumer in this file reads it).
function planHitsAt(root) {
  const hits = [];
  let dirs = [];
  try { dirs = readdirSync(join(root, 'specs'), { withFileTypes: true }); } catch { dirs = []; }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    let content;
    try { content = readFileSync(join(root, 'specs', d.name, 'PLAN.md'), 'utf8'); } catch { continue; }
    for (const line of content.split('\n')) {
      if (line.includes(needle)) hits.push({ slug: d.name, line });
    }
  }
  return hits;
}

// Every directory name under `.devloop/worktrees/` — candidates only; each is confirmed via
// resolveFeatureRoot before its specs/ is ever read (a half-created/corrupt dir there is simply
// skipped here — unrelated to the ambiguous-DENY rule, which is about the RESOLVED task's own root,
// not every sibling directory this repo-wide sweep happens to pass over).
function registeredWorktreeSlugs() {
  let names = [];
  try {
    names = readdirSync(join('.devloop', 'worktrees'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch { names = []; }
  return names;
}

// Fallback source 3: today's main-root sweep PLUS every registered worktree's specs/, same-slug
// deduped with the FR copy winning. When no worktrees are registered this degrades to EXACTLY
// mainHits (today's byte-identical sweep) — the in-tree identity path.
function fallbackHits() {
  const mainHits = planHitsAt(process.cwd());
  const wtHitsBySlug = new Map(); // slug -> hits[] found at that slug's own registered FR
  for (const wtSlug of registeredWorktreeSlugs()) {
    const fr = resolveFeatureRoot(wtSlug);
    if (fr.state !== 'worktree') continue; // not actually registered (or ambiguous) -> not this sweep's business
    const h = planHitsAt(fr.root);
    if (h.length) wtHitsBySlug.set(wtSlug, h);
  }
  const slugsWithFR = new Set(wtHitsBySlug.keys());
  const keptMainHits = mainHits.filter((h) => !slugsWithFR.has(h.slug)); // FR copy wins -> drop the main-root dup
  return [...keptMainHits, ...[...wtHitsBySlug.values()].flat()];
}

let hits = [];
let primaryRoot = null;
if (explicitRoot) {
  primaryRoot = explicitRoot; // trust the caller's own seat literally — D3.3
} else {
  const activeSlug = (() => {
    try {
      const s = readFileSync(join('.devloop', 'state', 'active'), 'utf8').trim();
      return s || null;
    } catch { return null; }
  })();
  if (activeSlug) {
    const fr = resolveFeatureRoot(activeSlug);
    // ambiguous -> primaryRoot stays null -> hits stays [] -> falls through to the fallback sweep
    // below, never silently reading the active slug's specs/ from the wrong root.
    if (fr.state !== 'ambiguous') primaryRoot = fr.root;
  }
}
if (primaryRoot) hits = planHitsAt(primaryRoot);
if (hits.length === 0) hits = fallbackHits();

if (hits.length !== 1) process.exit(0);
if (!hits[0].line.includes('[tdd]')) process.exit(0);

// RED-check evidence seat: resolved fresh from the matched task's OWN slug, independent of which
// source found it — a stale/foreign `--root` or active-pointer value never substitutes for
// the resolved task's real feature root. Ambiguous -> DENY: RED can't be confirmed at a root that
// isn't real, and fail-open here would let an FR-side violation sail through (D1's "never guess").
const evidenceFR = resolveFeatureRoot(hits[0].slug);
if (evidenceFR.state === 'ambiguous') {
  const reason = `devloop TDD gate: feat(${scope}) is a [tdd] task whose feature root is ambiguous ` +
    `— .devloop/worktrees/${hits[0].slug} exists but is not a registered git worktree, so RED cannot ` +
    `be confirmed. Resolve the worktree state before committing. See specs/${hits[0].slug}/PLAN.md.`;
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
  process.exit(0);
}
const seat = evidenceFR.root;

// RED check: a preceding test(<scope>) commit on HEAD history → allow. This is the ONE place where
// deny-only-confirmed OUTRANKS fail-open (mirrors the reference gate): a git-log failure/empty (no commits
// yet, not a repo, or nothing in the resolved range) means no test(<scope>) exists → the confirmed
// violation → DENY. So degrade the git call to '' LOCALLY — never let it reach the fail-open above.
// baseRef bound: the resolved slug (hits[0].slug — the exactly-one PLAN owner above) may
// have a `.devloop/state/<slug>.base` recording its branch point; when it resolves to a real commit,
// scan `<base>..HEAD` only so a pre-branch stale test(<scope>) can no longer satisfy the RED check.
// `.base` itself is always read main-root (D1 — machine state never moves); `seat` only bounds the
// cat-file existence check and the log itself, mirroring stage-guard.mjs/heal-guard.mjs.
let range = null;
try {
  const raw = readFileSync(join('.devloop', 'state', `${hits[0].slug}.base`), 'utf8').trim();
  if (/^[0-9a-f]{40}$/.test(raw)) {
    execFileSync('git', ['cat-file', '-e', `${raw}^{commit}`], { cwd: seat, stdio: 'ignore' });
    range = `${raw}..HEAD`;
  }
} catch { range = null; }
let log = '';
try {
  const args = range ? ['log', range, '--format=%s'] : ['log', '--format=%s'];
  log = execFileSync('git', args, { cwd: seat, encoding: 'utf8' });
} catch { log = ''; }
const redRe = new RegExp('^test\\(' + scope + '\\):');
if (log.split('\n').some((l) => redRe.test(l))) process.exit(0);

// Confirmed violation → deny. Write the JSON then fall off the end (no process.exit, which can truncate
// stdout on some platforms); the decision rides in the stdout JSON, exit code stays 0.
const reason = `devloop TDD gate: feat(${scope}) is a [tdd] task with no preceding test(${scope}) commit. Commit the failing test first (RED), then feat (GREEN). See specs/${hits[0].slug}/PLAN.md.`;
console.log(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: reason,
  },
}));
