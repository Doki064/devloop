#!/usr/bin/env node
// devloop doctor-scan — Phase-2 pipeline-health scanner + safe-fix. Deterministic, read-only unless
// --fix. Mirrors drive's own consistent-prefix entry rule (skills/drive/SKILL.md's fail-closed resume
// check) so doctor's verdict never disagrees with what drive itself would do. Node built-ins only.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lint } from './intent-lint.mjs';
import { resolveBehavior } from './config-get.mjs';
import { resolveFeatureRoot } from './feature-root.mjs';

// Learn-stale integration: guarded dynamic import so an absent or failing
// scripts/learn-stale.mjs (older plugin checkouts, or a broken module) never crashes doctor — it
// just degrades staleLearnDocs to an empty list. Loaded once at module-evaluation time (top-level
// await, transparent to any static importer of this module) so doctorScan itself stays synchronous
// — the existing test suite calls it without awaiting.
let learnStaleFn = null;
try {
  ({ learnStale: learnStaleFn } = await import('./learn-stale.mjs'));
} catch {
  learnStaleFn = null;
}

function exists(p) {
  try { fs.statSync(p); return true; } catch { return false; }
}

// git signals are best-effort — absent git / non-repo dir never throws, just yields empty/false.
// stdio: ['ignore','pipe','pipe'] — a non-repo dir makes git write a "fatal: not a git repository"
// to stderr; we catch and treat it as "no signal", so don't let it leak to the parent's terminal.
const GIT_STDIO = ['ignore', 'pipe', 'pipe'];

// devloop's own in-flight state is NOT the user's dirty tree. During a mid-pipeline resume the pipeline
// artifacts (`specs/<slug>/SPEC.md`, `PLAN.md`, …) are still untracked (drive commits them only at its
// last step, after verify) and so is the machine state under `.devloop/state/` (markers, the active
// pointer, one-shots) + `.devloop/archive/` + `.devloop/worktrees/` (init/worktree-start gitignore all
// three). `git status` always lists all of these, so counting them would BLOCK every resume — the very
// artifacts/markers a resume needs would trip the dirty-tree guard. So drop untracked lines under
// `specs/`, `.devloop/state/`, `.devloop/archive/`, and `.devloop/worktrees/` — NOT `.devloop/`
// wholesale: `.devloop/ROADMAP.md` and `.devloop/CONSTITUTION.md` are committed-shape durables, so an
// untracked one is a real uncommitted file and MUST count dirty. `.devloop/worktrees/<slug>` itself is
// a registered git worktree, not ordinary tracked/untracked content — it can surface as `??` in the
// window before worktree-start's own `.gitignore` commit lands (or if that commit was skipped because
// `.gitignore` had local edits), and must never itself count as the user's dirty tree. Any USER change
// (untracked file elsewhere, or ANY tracked modification/deletion — including to a committed artifact)
// still marks the tree dirty.
function isMachineNoise(porcelainLine) {
  if (porcelainLine.slice(0, 2) !== '??') return false; // only untracked lines are ours to ignore
  const p = porcelainLine.slice(3);
  // ponytail: git quotes porcelain paths with spaces/special chars (`?? "specs/a b.md"`), which would
  // miss this prefix test and count as dirty. devloop's own machine state is always plain ASCII
  // (SPEC.md, *.done, hyphen slugs), so this only mis-fires on a USER's spaced file under specs/ — and
  // fails CLOSED (spurious BLOCK, never a missed dirty tree). Upgrade to `git status --porcelain -z` if
  // that ever bites (NUL-delimited, unquoted — but then handle the rename dual-field split).
  return p.startsWith('.devloop/state/') || p.startsWith('.devloop/archive/') ||
    p.startsWith('.devloop/worktrees/') || p.startsWith('specs/');
}

function gitDirtyTree(cwd) {
  try {
    // --untracked-files=all is REQUIRED, not a tweak: default porcelain collapses a fully-untracked
    // directory to ONE `?? .devloop/` line, which the prefix test above cannot classify (an untracked
    // `.devloop/ROADMAP.md` and an untracked `.devloop/state/active` would produce identical output).
    const out = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd, encoding: 'utf8', stdio: GIT_STDIO });
    return out.split('\n').some((l) => l.length > 0 && !isMachineNoise(l));
  } catch {
    return false;
  }
}

function gitCommittedMarkers(cwd) {
  try {
    // Pathspec is all of `.devloop/state` (broader than the markers, deliberately): nothing under
    // state/ is ever legitimately tracked, and init gitignores it — so a tracked one was force-added.
    // `.devloop/ROADMAP.md`/`CONSTITUTION.md` are SUPPOSED to be tracked and stay outside this scope.
    const out = execFileSync('git', ['ls-files', '--', '.devloop/state'], {
      cwd,
      encoding: 'utf8',
      stdio: GIT_STDIO,
    });
    return out.split('\n').filter((l) => l.trim().length > 0).sort();
  } catch {
    return [];
  }
}

// rewrittenTddHistory: advisory guard for a mid-implement TDD RED/GREEN pair
// destroyed by history rework (a squash/fold that drops the test(<scope>) commit). Mirrors
// tdd-gate's PLAN lookup (hooks/scripts/tdd-gate.mjs:52-61) but reversed (PLAN -> commits, not
// commit -> PLAN) and repo-wide-swept via the passed-in `cwd` (join(cwd, 'specs') — a literal
// readdirSync('specs') copy would read the wrong repo under test).
//
// Known limitation classes (accepted, advisory severity only):
//   - range class (BOTH directions), now bounded when a `.devloop/state/<slug>.base` exists and
//     resolves to a valid commit: the git log call scans `<base>..HEAD` only, so a
//     post-ship-squashed old feature's surviving feat(<scope>) can no longer false-alarm and a
//     surviving prior-cycle test(<scope>) can no longer mask a real miss. Absent/invalid `.base`
//     (a base sha that no longer resolves to a commit) falls back to the prior
//     unbounded scan — the range class re-opens there, same fail-open posture as without baseRef bounding.
//     Same one-shot `.base` file as tdd-gate.mjs / heal-guard.mjs consume; each resolves its own
//     slug independently (tdd-gate from its own PLAN sweep, heal-guard from the active pointer).
//   - miss class: a shared scope token (within one PLAN or across PLANs) is "ambiguous, not
//     evaluated" — exactly tdd-gate's own allow — so a destroyed pair under a shared token is
//     invisible here; verify's 2b hard-fail remains the net.

// Resolves the `<base>..HEAD` git-log range for a slug's recorded branch point, or null when no
// bound applies (absent `.base`, malformed content, or a sha that no longer resolves to a commit —
// all three fail OPEN to the unbounded scan, never a false miss/false-alarm suppression).
// stateCwd: main root — `.base` is machine state, never FR-seated. gitCwd: the FR seat the
// resolved range's `cat-file`/`log` calls run against (worktrees share one object store, so this
// only actually matters for the log's own HEAD, not commit-existence — see the caller).
function resolveBaseRange(stateCwd, gitCwd, slug) {
  try {
    const raw = fs.readFileSync(join(stateCwd, '.devloop', 'state', `${slug}.base`), 'utf8').trim();
    if (!/^[0-9a-f]{40}$/.test(raw)) return null;
    execFileSync('git', ['cat-file', '-e', `${raw}^{commit}`], { cwd: gitCwd, stdio: GIT_STDIO });
    return `${raw}..HEAD`;
  } catch {
    return null;
  }
}

// stateCwd: main root — the plan.done existence guard reads machine state, never FR-seated.
// frCwd: the feature-root seat for every tree/git/history read below (PLAN.md, sibling specs/,
// git log) — in worktree mode the feature branch's HEAD only exists there, not at stateCwd.
function computeRewrittenTddHistory(stateCwd, frCwd, slug) {
  if (!exists(join(stateCwd, '.devloop', 'state', slug, 'plan.done'))) return [];

  let scannedPlan;
  try {
    scannedPlan = fs.readFileSync(join(frCwd, 'specs', slug, 'PLAN.md'), 'utf8');
  } catch {
    return [];
  }
  const scannedLines = scannedPlan.split('\n');
  if (!scannedLines.some((l) => l.includes('[tdd]'))) return [];

  // Candidate scope tokens: [tdd]-tagged lines in the SCANNED plan only. Charset rule reversed from
  // tdd-gate.mjs:42 (there applied to the commit subject): a PLAN scope token outside
  // [A-Za-z0-9_-]+ contributes nothing.
  const candidates = [];
  for (const line of scannedLines) {
    if (!line.includes('[tdd]')) continue;
    const m = line.match(/scope=`([^`]*)`/);
    if (m && /^[A-Za-z0-9_-]+$/.test(m[1])) candidates.push(m[1]);
  }

  // Repo-wide sweep, same algorithm as tdd-gate.mjs:52-61, FR-seated (siblings live alongside this
  // slug's own specs/ at the same seat).
  let dirs = [];
  try { dirs = fs.readdirSync(join(frCwd, 'specs'), { withFileTypes: true }); } catch { dirs = []; }
  const planBySlug = new Map();
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    try { planBySlug.set(d.name, fs.readFileSync(join(frCwd, 'specs', d.name, 'PLAN.md'), 'utf8')); } catch { /* no PLAN.md in this slug dir */ }
  }

  let log = '';
  try {
    const range = resolveBaseRange(stateCwd, frCwd, slug);
    const args = range ? ['log', range, '--format=%s'] : ['log', '--format=%s'];
    log = execFileSync('git', args, { cwd: frCwd, encoding: 'utf8', stdio: GIT_STDIO });
  } catch { log = ''; }
  const subjects = log.split('\n'); // newest-first (git log default order)

  const offending = [];
  for (const scope of candidates) {
    const needle = 'scope=`' + scope + '`';
    const hits = [];
    for (const [planSlug, content] of planBySlug) {
      for (const line of content.split('\n')) {
        if (line.includes(needle)) hits.push({ slug: planSlug, line });
      }
    }
    if (hits.length !== 1) continue; // multiple/absent hits -> ambiguous, not evaluated (round-3/4)
    if (!hits[0].line.includes('[tdd]')) continue; // a standard task legitimately commits feat(<scope>)
    if (hits[0].slug !== slug) continue; // unique hit belongs to a SIBLING slug -> its business, not ours

    // Positional newest-first check (NOT tdd-gate's existence-only RED check, which never needed
    // ordering because the feat isn't committed yet at hook time): fires when the newest
    // feat(<scope>) has no test(<scope>) OLDER than it (an older commit sits at a HIGHER index in
    // this newest-first list).
    const featRe = new RegExp('^feat\\(' + scope + '\\):');
    const testRe = new RegExp('^test\\(' + scope + '\\):');
    const featIdx = subjects.findIndex((s) => featRe.test(s));
    if (featIdx === -1) continue; // no feat commit yet -> mid-implement, nothing to rewrite
    const hasOlderTest = subjects.some((s, i) => i > featIdx && testRe.test(s));
    if (!hasOlderTest) offending.push(scope);
  }
  return offending;
}

export function doctorScan(slug, { fix = false, cwd = process.cwd(), mode = 'attended' } = {}) {
  // Feature-root (FR) seat split: `specs/<slug>/` and its git
  // history live at the FR (a registered worktree in worktree mode, the repo root otherwise); every
  // `.devloop/state/` read stays at `cwd` (main root) regardless. `ambiguous` (a
  // `.devloop/worktrees/<slug>` dir that exists but isn't a registered worktree) must never fall
  // back to grading `cwd` as if it were the feature tree — point every FR-seated read at a
  // synthetic, guaranteed-absent path instead, so each one falls through its OWN existing
  // "can't find this" -> none/false shape (missing dir, non-repo dir, unreadable file) below,
  // rather than a new bespoke branch.
  const fr = resolveFeatureRoot(slug, cwd);
  const AMBIGUOUS_FR_SENTINEL = join(cwd, '.devloop', 'state', '.fr-ambiguous-unresolved');
  const frRoot = fr.state === 'worktree' ? fr.root : fr.state === 'in-tree' ? cwd : AMBIGUOUS_FR_SENTINEL;

  // Two homes, deliberately: committed feature docs live under `specs/<slug>/`, machine state (the
  // `.done` markers) under gitignored `.devloop/state/<slug>/`. Never collapse these back into one dir.
  const specDir = join(frRoot, 'specs', slug);
  const markerDir = join(cwd, '.devloop', 'state', slug);
  // discuss.done/research.done join this roster too (needed so the hash rule below can drop them as
  // downstream victims of a stale-hashed upstream marker) even though neither joins the EXISTENCE-
  // based staleNames rule further down — see that rule's comment for the existence-vs-hash split.
  const markerPaths = {
    'discuss.done': join(markerDir, 'discuss.done'),
    'research.done': join(markerDir, 'research.done'),
    'spec.done': join(markerDir, 'spec.done'),
    'plan.done': join(markerDir, 'plan.done'),
    'implement.done': join(markerDir, 'implement.done'),
  };
  const relMarkerPaths = {
    'discuss.done': `.devloop/state/${slug}/discuss.done`,
    'research.done': `.devloop/state/${slug}/research.done`,
    'spec.done': `.devloop/state/${slug}/spec.done`,
    'plan.done': `.devloop/state/${slug}/plan.done`,
    'implement.done': `.devloop/state/${slug}/implement.done`,
  };

  const specMdExists = exists(join(specDir, 'SPEC.md'));
  const planMdExists = exists(join(specDir, 'PLAN.md'));

  // Consistent-prefix repair (mirrors drive's fail-closed resume rule):
  //   SPEC.md missing  -> spec/plan/implement.done are all stale (everything derives from SPEC).
  //   PLAN.md missing (SPEC present) -> plan/implement.done are stale.
  //   both present -> nothing stale from this rule (non-monotonic-but-consistent sets are left alone).
  let staleNames = [];
  if (!specMdExists) {
    staleNames = ['spec.done', 'plan.done', 'implement.done'];
  } else if (!planMdExists) {
    staleNames = ['plan.done', 'implement.done'];
  }

  // Hash-stamped marker parity (a cross-stream contract shared with drive, which writes the stamps
  // this doctor seam reads): drive stamps discuss.done/spec.done/plan.done with an `artifact=<sha1>`
  // content line (discuss.done only when INTENT.md exists — the evaluation-marker asymmetry;
  // research.done and implement.done never stamp — no single artifact of their own). A marker WITHOUT
  // the line (an older marker written before hash-stamping existed) is existence-only, back-compat fail-open — skipped entirely below. A
  // STAMPED marker whose hash no longer matches its artifact's current `git hash-object` — including
  // the artifact having vanished entirely (a `git hash-object` error reads as "no match") — is a
  // mismatch: that marker AND every downstream marker are stale, byte-mirroring drive's own resume
  // entry-check rule. This joins the SAME staleMarkers/BLOCK/--fix class as the existence-based rule
  // above, extending it rather than replacing it — a marker can be flagged by either rule.
  const HASH_ARTIFACT = { 'discuss.done': 'INTENT.md', 'spec.done': 'SPEC.md', 'plan.done': 'PLAN.md' };
  const HASH_DOWNSTREAM = {
    'discuss.done': ['research.done', 'spec.done', 'plan.done', 'implement.done'],
    'spec.done': ['plan.done', 'implement.done'],
    'plan.done': ['implement.done'],
  };
  function gitHashObject(file) {
    try {
      return execFileSync('git', ['hash-object', file], { cwd: frRoot, encoding: 'utf8', stdio: GIT_STDIO }).trim();
    } catch {
      return null; // artifact missing/unreadable -> never equals a real stamp -> mismatch
    }
  }
  const hashStaleNames = new Set();
  for (const [name, artifactFile] of Object.entries(HASH_ARTIFACT)) {
    if (!exists(markerPaths[name])) continue;
    const content = fs.readFileSync(markerPaths[name], 'utf8');
    const m = content.match(/^artifact=([0-9a-f]{40})$/m);
    if (!m) {
      if (!/^artifact=/m.test(content)) continue; // unstamped -> existence-only, never joins the hash rule
      // present-but-malformed stamp: drive's sed-extract can never equal a real hash, so drive
      // treats it as a mismatch — mirror that polarity here (unmanufacturable by the frozen
      // writers, but the byte-mirror must hold on every input).
      hashStaleNames.add(name);
      for (const down of HASH_DOWNSTREAM[name]) hashStaleNames.add(down);
      continue;
    }
    const current = gitHashObject(join(specDir, artifactFile));
    if (current !== m[1]) {
      hashStaleNames.add(name);
      for (const down of HASH_DOWNSTREAM[name]) hashStaleNames.add(down);
    }
  }
  staleNames = Array.from(new Set([...staleNames, ...hashStaleNames]));

  let staleMarkers = staleNames
    .filter((name) => exists(markerPaths[name]))
    .map((name) => relMarkerPaths[name])
    .sort();

  // Dirty-tree arm: identity (grade `cwd`) ONLY when the `worktree` behavior toggle is
  // literally 'off' AND there is no registered FR (state='in-tree') — today's exact behavior, byte-
  // identical whether the toggle row is absent, 'on', or anything else, as long as no worktree
  // exists. Every other combination follows resolution, not the toggle (D8 — existing state wins):
  // a registered FR (state='worktree') always grades the FR, even with the toggle 'off'. Toggle-on
  // with no FR grades NOTHING — the load-bearing recovery arm: the pre-resume doctor fires before
  // drive's step 1 gets a chance to re-attach a lost worktree, and a main-tree grade there would
  // BLOCK on the user's own unrelated dirt. `ambiguous` converges to the same "grade nothing" shape
  // — ambiguity is never a valid seat to grade, and falling back to `cwd` would grade the main tree
  // as if it were the feature tree, exactly what D7 forbids.
  let configText = '';
  try { configText = fs.readFileSync(join(cwd, '.devloop', 'CONFIG.md'), 'utf8'); } catch { configText = ''; }
  const worktreeOff = resolveBehavior(configText, 'worktree') === 'off';
  let dirtyTree;
  if (worktreeOff && fr.state === 'in-tree') {
    dirtyTree = gitDirtyTree(cwd);
  } else if (fr.state === 'worktree') {
    dirtyTree = gitDirtyTree(fr.root);
  } else {
    dirtyTree = false; // no-FR skip arm (state='in-tree', toggle on/default) or ambiguous
  }
  const committedMarkers = gitCommittedMarkers(cwd);

  // Front-end awareness: INTENT.md present -> lint it BARE (no stage token). Stage-gated joins
  // (stage=research/spec) are stage-owned self-checks, not doctor's — a stage token here would wedge
  // every other stage's resume on a coverage rule it doesn't own (e.g. a route=research Q with no
  // RESEARCH.md yet, mid-discuss). Absent INTENT.md -> field stays empty, behavior byte-identical to
  // pre-front-end doctor. discuss.done/research.done deliberately do NOT join the EXISTENCE-based
  // consistent-prefix stale-marker rule above (no mandatory artifact checked that way) — they're
  // covered by the committed-marker git check below like any other marker. The separate HASH-stamp
  // rule above is different: any marker bearing an `artifact=` line joins
  // IT regardless of this existence exclusion — in practice a stamped discuss.done joins the hash
  // rule while still never joining staleNames' existence check; research.done never stamps, so it
  // never joins the hash rule either (it can still appear in staleMarkers as a downstream victim of
  // a stale discuss.done).
  const intentPath = join(specDir, 'INTENT.md');
  const intentLintViolations = exists(intentPath) ? lint(intentPath) : [];

  // staleLearnDocs: advisory only — degraded input quality (a learn doc has drifted from the code
  // it describes), never a pipeline inconsistency, so it must NEVER escalate to BLOCK in either
  // mode (contrast intentLintViolations, which IS auto-BLOCK). Wrapped in its own try/catch too —
  // a present-but-throwing learnStale() degrades the same as an absent module.
  let staleLearnDocs = [];
  try {
    if (learnStaleFn) {
      const { docs = [] } = learnStaleFn(cwd) || {};
      staleLearnDocs = docs
        .filter((d) => d.status === 'stale')
        .map(({ file, reason, evidence }) => ({ file, reason, evidence }));
    }
  } catch {
    staleLearnDocs = [];
  }

  // rewrittenTddHistory: advisory only, same rule as staleLearnDocs above — must NEVER escalate to
  // BLOCK. The whole helper sits in its own try/catch degrading to [] (doctorScan has no outer
  // catch); a present-but-throwing computeRewrittenTddHistory() degrades the same as no trigger.
  let rewrittenTddHistory = [];
  try {
    rewrittenTddHistory = computeRewrittenTddHistory(cwd, frRoot, slug);
  } catch {
    rewrittenTddHistory = [];
  }

  // claudeMdBloat (doc-hygiene doctor): advisory only, same recipe as staleLearnDocs
  // above — own try/catch -> [], ISSUES in both modes, NEVER escalate to BLOCK, never auto-fixed
  // (prose refactor is never doctor-fixable). Flags the TARGET repo's own root CLAUDE.md (never
  // devloop's plugin CLAUDE.md) against the instruction budget ARCHITECTURE.md principle 6 names
  // ("plain-path pointers not eager `@`-imports; instruction budget ~150-200 lines") — LINE_BUDGET
  // takes the stated upper bound; IMPORT_BUDGET is a small tolerance (a rare deliberate `@`-import
  // is not bloat, a CLAUDE.md built mostly of them is). Missing target CLAUDE.md (a valid, common
  // state — greenfield or no docs yet) -> [].
  const CLAUDE_MD_LINE_BUDGET_DEFAULT = 200;
  const CLAUDE_MD_IMPORT_BUDGET_DEFAULT = 5;
  // Both budgets are configurable via `.devloop/CONFIG.md`'s `## Behavior` section
  // (claude-md-line-budget / claude-md-import-budget) — resolveBehavior is fail-open, so a missing
  // file/section/row already yields '' here. A non-numeric or non-positive override is ALSO treated
  // as absent (falls back to the default) rather than propagating a nonsensical budget.
  function resolveBudget(settingName, fallback) {
    let configText;
    try {
      configText = fs.readFileSync(join(cwd, '.devloop', 'CONFIG.md'), 'utf8');
    } catch {
      return fallback;
    }
    const raw = resolveBehavior(configText, settingName);
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : fallback;
  }
  function computeClaudeMdBloat() {
    let content;
    try {
      content = fs.readFileSync(join(cwd, 'CLAUDE.md'), 'utf8');
    } catch {
      return [];
    }
    const lineBudget = resolveBudget('claude-md-line-budget', CLAUDE_MD_LINE_BUDGET_DEFAULT);
    const importBudget = resolveBudget('claude-md-import-budget', CLAUDE_MD_IMPORT_BUDGET_DEFAULT);
    const lineCount = content.split('\n').length;
    // ponytail: line-start/whitespace-anchored heuristic for an eager `@`-import token (the
    // `@path/to/file.md` syntax, as opposed to a plain-path pointer) — good enough for an advisory,
    // never-BLOCK field; an email-like `user@host.md` string is the only realistic false-positive
    // shape and is vanishingly rare inside a CLAUDE.md. Upgrade to a stricter path-grammar parse if
    // that ever bites.
    const importCount = (content.match(/(^|\s)@[^\s]+\.(md|txt)\b/gm) || []).length;
    const issues = [];
    if (lineCount > lineBudget) {
      issues.push(`CLAUDE.md is ${lineCount} lines (budget ${lineBudget}) — split into docs/ routed by plain-path pointers`);
    }
    if (importCount > importBudget) {
      issues.push(`CLAUDE.md carries ${importCount} eager @-imports (budget ${importBudget}) — prefer plain-path pointers (ARCHITECTURE.md principle 6)`);
    }
    return issues;
  }
  let claudeMdBloat = [];
  try {
    claudeMdBloat = computeClaudeMdBloat();
  } catch {
    claudeMdBloat = [];
  }

  // The pointer is stale only when the slug has NEITHER home: no `specs/<slug>/` committed docs AND no
  // `.devloop/state/<slug>/` markers. Testing `specs/` alone would call a LIVE pre-spec resume stale —
  // the first marker write creates `.devloop/state/<slug>/`, while `specs/<slug>/` only appears once
  // spec writes SPEC.md — so `--fix` would delete the pointer drive just wrote.
  const activePath = join(cwd, '.devloop', 'state', 'active');
  let stalePointer = false;
  if (exists(activePath)) {
    const pointedSlug = fs.readFileSync(activePath, 'utf8').trim();
    if (pointedSlug && !exists(join(cwd, 'specs', pointedSlug)) && !exists(join(cwd, '.devloop', 'state', pointedSlug))) stalePointer = true;
  }

  const fixed = [];
  if (fix && !dirtyTree) {
    // Only mutate on a CLEAN tree. A dirty tree is a BLOCK regardless, so fixing unblocks nothing — and
    // deleting resume markers while the tree is dirty is itself "discarding" (the invariant is preserve,
    // never discard): if the user restores a deleted tracked artifact, a marker we already removed would
    // force a needless re-run of a completed — possibly interactive — stage. So defer all fixes to a
    // clean-tree run. NEVER delete an artifact; NEVER touch a committed marker (guarded below too).
    const stillStale = [];
    for (const rel of staleMarkers) {
      // A committed (tracked) marker is NEVER rm'd — deleting it would dirty a clean tree and mutate
      // committed state; it's a git-hygiene issue for the human to `git rm --cached` (`.devloop/state/`
      // is already gitignored, so a tracked marker was force-added), not doctor's to silently fix.
      // Leave it in staleMarkers so the verdict stays BLOCK and the marker is surfaced.
      if (committedMarkers.includes(rel)) { stillStale.push(rel); continue; }
      const abs = join(cwd, rel);
      fs.rmSync(abs, { force: true });
      fixed.push(`removed stale marker ${rel}`);
    }
    staleMarkers = stillStale; // post-fix: orphaned markers cleared; any committed stale marker remains

    if (stalePointer) {
      fs.rmSync(activePath, { force: true });
      fixed.push('removed stale .devloop/state/active pointer');
      stalePointer = false;
    }
  }

  let verdict = 'CLEAN';
  const unresolvedStale = staleMarkers.length > 0;
  const committedInAuto = mode === 'auto' && committedMarkers.length > 0;
  const intentViolationsInAuto = mode === 'auto' && intentLintViolations.length > 0;
  const intentViolationsInAttended = mode === 'attended' && intentLintViolations.length > 0;
  if (dirtyTree || unresolvedStale || committedInAuto || intentViolationsInAuto) {
    // auto: an unfixable prose/shape violation would wedge a downstream self-check on bytes doctor
    // cannot safely rewrite — BLOCK, never worked around.
    verdict = 'BLOCK';
  } else if (
    fixed.length > 0 ||
    (mode === 'attended' && committedMarkers.length > 0) ||
    stalePointer ||
    intentViolationsInAttended ||
    staleLearnDocs.length > 0 ||
    rewrittenTddHistory.length > 0 ||
    claudeMdBloat.length > 0
  ) {
    // attended: named remedy is fix INTENT.md per the printed violations, or delete the front-end trio
    // (INTENT.md/RESEARCH.md/ASSUMPTIONS.md) to restart the front door — never doctor-fixable itself.
    // staleLearnDocs, rewrittenTddHistory, and claudeMdBloat are deliberately in this branch only, in
    // BOTH modes — see the comments above where each is computed; never let any of the three join the
    // BLOCK condition above.
    verdict = 'ISSUES';
  }

  return {
    slug,
    staleMarkers,
    dirtyTree,
    stalePointer,
    committedMarkers,
    intentLintViolations,
    staleLearnDocs,
    rewrittenTddHistory,
    claudeMdBloat,
    fixed,
    verdict,
  };
}

const MODES = ['auto', 'attended'];
const USAGE = 'usage: doctor-scan.mjs <slug> [--fix] [--mode auto|attended]';

function main() {
  const args = process.argv.slice(2);
  const fix = args.includes('--fix');
  const modeIdx = args.indexOf('--mode');
  const mode = modeIdx !== -1 ? args[modeIdx + 1] : 'attended';
  const slug = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--mode');
  // An out-of-enum --mode (typo, wrong case, missing value) must NEVER fall through: neither the
  // `mode === 'auto'` nor the `mode === 'attended'` branch would match, silently downgrading an auto
  // BLOCK to CLEAN. Reject it like intent-lint rejects stage=bogus — usage + exit 1, never a scan.
  if (!slug || !MODES.includes(mode)) {
    console.error(USAGE);
    process.exit(1);
  }
  const result = doctorScan(slug, { fix, mode });
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
