#!/usr/bin/env node
// devloop fr-seat-lint — scans skill/agent prose for feature-root (FR) seat-model violations. The
// worktree-isolation contract requires state/tree operations to seat at the RIGHT root — this
// scanner enforces the shapes that determinism, not reasoning, must guarantee. Reuses
// shell-free.mjs's span-walking machinery (fence tracking, multi-line backtick-span joining,
// fenced-lang skip) — same span model, disjoint
// candidacy: shell-free asks "is this shell-portable", this asks "does this command seat at the
// right root". No citation exemption here — unlike shell-free, a descriptive "example" of a
// wrong-seated command is still teaching the wrong shape, so every span is checked at face value
// (the corpus's own sanctioned-shape citations are written to already match the rules, not to need
// an escape hatch). Read-only, like shell-free; never shares a helper name with a writer.
//
// Rules (each scoped as noted; corpus enforcing at zero):
//  1. STATE-NEVER-PREFIXED — two shapes, differently scoped. (a) agents/*.md only: a
//     `.devloop/state/...` command must never carry a seat prefix (cd/Set-Location lead) — a skill's
//     cd/Set-Location lead is already fully banned by rule 2 below regardless of what it touches, so
//     this half would be redundant there. (b) agents/*.md AND skills/*.md: a `.devloop/state/` path
//     must never itself appear prefixed with `<feature-root>/` — state is always main-root, never
//     FR-relative, and a skill's `node ...` call can misseat a state path this way without ever
//     using cd, so rule 2 alone can't catch it.
//  2. SEAT-PREFIX-EXEMPTION — `cd <feature-root> && `/`Set-Location <feature-root>; ` is the one
//     sanctioned compound-shell shape, ONLY in agents/*.md and ONLY with that exact placeholder; a
//     cd/Set-Location lead anywhere else (skills/*.md) is always a violation — main-session skills
//     seat via `-C`/`--root`, never `cd`.
//  3. BRANCH-START-CONFINEMENT — `branch-start.mjs` is drive's own off/degrade helper; any mention
//     outside `skills/drive/SKILL.md` is a violation (no citation exemption — other files must not
//     even discuss it by name).
//  4. ROOT-CARRIAGE (skills/*.md except init/learn/decompose/adopt) — a `commit-if-staged.mjs`
//     invocation whose span contains `--path specs/` OR `--path .devloop/ROADMAP.md` must also carry
//     `--root` in the same span (both are FR-seated homes, per D6); every `archive-sweep.mjs`
//     invocation must carry `--root` (it takes no `--path` — it always touches `specs/<slug>/`).
//  5. SPIKE-UNSEATED (any file) — a `spike-worktree.mjs` invocation must never carry a seat prefix
//     (its worktree is a disposable per-question tmpdir, never the feature root).
//
// Node built-ins only. Matches shell-free.mjs's shape: exported scan function + CLI entry.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { walkSpans } from './shell-free.mjs';

const CD_LEAD_RE = /^(cd|Set-Location)$/;
// The joined/trimmed span drops a trailing space that may have sat before the closing backtick
// (`cd <feature-root> && ` in the source becomes `cd <feature-root> &&` once trimmed) — match the
// prefix followed by whitespace or end-of-string so the exact-placeholder shape still passes.
const SEAT_EXACT_RE = /^(cd <feature-root> &&|Set-Location <feature-root>;)(\s|$)/;

function isAgentFile(filePath) { return /(^|[\\/])agents[\\/]/.test(filePath); }
function isSkillFile(filePath) { return /(^|[\\/])skills[\\/]/.test(filePath); }
function skillName(filePath) {
  const m = filePath.match(/(^|[\\/])skills[\\/]([^\\/]+)[\\/]/);
  return m ? m[2] : null;
}
const ROOT_CARRIAGE_EXEMPT = new Set(['init', 'learn', 'decompose', 'adopt']);

function leadWord(text) { return text.trim().split(/\s+/)[0]; }

function ruleStateNeverPrefixed(text, filePath, lineNo, out) {
  if (!text.includes('.devloop/state/')) return;
  const lead = leadWord(text);

  // (a) seat-prefix-lead shape: agents/*.md only — a skill's cd/Set-Location lead is already fully
  // banned by rule 2 (SEAT-PREFIX-EXEMPTION) regardless of whether it touches .devloop/state/.
  if (isAgentFile(filePath) && CD_LEAD_RE.test(lead)) {
    out.push({
      file: filePath, line: lineNo, excerpt: text, rule: 'STATE-NEVER-PREFIXED',
      reason: '.devloop/state/ command carries a seat prefix — state is always main-root, never FR-seated',
    });
    return;
  }

  // (b) path-prefix shape: binds agents AND skills — a `.devloop/state/` path written as
  // FR-relative (`<feature-root>/.devloop/state/...`) is wrong wherever it's taught.
  if (lead !== 'node') return;
  if (/<feature-root>\/\.devloop\/state\//.test(text)) {
    out.push({
      file: filePath, line: lineNo, excerpt: text, rule: 'STATE-NEVER-PREFIXED',
      reason: '.devloop/state/ path itself prefixed with <feature-root>/',
    });
  }
}

function ruleSeatPrefixExemption(text, filePath, lineNo, out) {
  const lead = leadWord(text);
  if (!CD_LEAD_RE.test(lead)) return;
  if (isAgentFile(filePath)) {
    if (!SEAT_EXACT_RE.test(text)) {
      out.push({
        file: filePath, line: lineNo, excerpt: text, rule: 'SEAT-PREFIX-EXEMPTION',
        reason: 'seat prefix must be exactly `cd <feature-root> && ` / `Set-Location <feature-root>; `',
      });
    }
    return;
  }
  out.push({
    file: filePath, line: lineNo, excerpt: text, rule: 'SEAT-PREFIX-EXEMPTION',
    reason: 'cd/Set-Location seat prefix is sanctioned only in agents/*.md — use -C/--root here',
  });
}

function ruleBranchStartConfinement(text, filePath, lineNo, out) {
  if (!text.includes('branch-start.mjs')) return;
  if (filePath.replace(/\\/g, '/').endsWith('skills/drive/SKILL.md')) return;
  out.push({
    file: filePath, line: lineNo, excerpt: text, rule: 'BRANCH-START-CONFINEMENT',
    reason: 'branch-start.mjs is drive-only; referenced outside skills/drive/SKILL.md',
  });
}

function ruleRootCarriage(text, filePath, lineNo, out) {
  if (!isSkillFile(filePath)) return;
  const skill = skillName(filePath);
  if (skill && ROOT_CARRIAGE_EXEMPT.has(skill)) return;
  if (leadWord(text) !== 'node') return;
  const hasRoot = /--root\b/.test(text);
  const carriesSeatPath = text.includes('--path specs/') || text.includes('--path .devloop/ROADMAP.md');
  if (text.includes('commit-if-staged.mjs') && carriesSeatPath && !hasRoot) {
    out.push({
      file: filePath, line: lineNo, excerpt: text, rule: 'ROOT-CARRIAGE',
      reason: 'commit-if-staged.mjs --path specs/... or .devloop/ROADMAP.md invocation missing --root in the same span',
    });
  }
  if (text.includes('archive-sweep.mjs') && !hasRoot) {
    out.push({
      file: filePath, line: lineNo, excerpt: text, rule: 'ROOT-CARRIAGE',
      reason: 'archive-sweep.mjs invocation missing --root in the same span',
    });
  }
}

function ruleSpikeUnseated(text, filePath, lineNo, out) {
  if (!text.includes('spike-worktree.mjs')) return;
  const lead = leadWord(text);
  if (lead !== 'node' && !CD_LEAD_RE.test(lead)) return;
  if (CD_LEAD_RE.test(lead)) {
    out.push({
      file: filePath, line: lineNo, excerpt: text, rule: 'SPIKE-UNSEATED',
      reason: 'spike-worktree.mjs invocation carries a seat prefix — its worktree is never the FR',
    });
  }
}

const RULES = [
  ruleStateNeverPrefixed,
  ruleSeatPrefixExemption,
  ruleBranchStartConfinement,
  ruleRootCarriage,
  ruleSpikeUnseated,
];

// Scan one file, returning every FR-seat-rule violation. Node builtins only.
export function scan(filePath) {
  const out = [];
  walkSpans(
    filePath,
    () => true, // candidacy is per-rule (substring/lead-word checks below), not a shared verb list
    (literal, lineNo) => {
      for (const rule of RULES) rule(literal, filePath, lineNo, out);
    }
  );
  return out;
}

const USAGE = 'usage: fr-seat-lint.mjs [--report] <file...>';

function main() {
  const args = process.argv.slice(2);
  const report = args.includes('--report');
  const files = args.filter((a) => a !== '--report');
  if (files.length === 0) {
    console.log(USAGE);
    process.exit(1);
  }

  let violations = 0;
  for (const file of files) {
    let entries;
    try {
      entries = scan(file);
    } catch (err) {
      console.log(`${file}: ${err.message}`);
      violations++;
      continue;
    }
    for (const e of entries) {
      violations++;
      console.log(`${file}:${e.line}: VIOLATION [${e.rule}]: ${e.excerpt}  (${e.reason})`);
    }
  }

  process.exit(report ? 0 : (violations === 0 ? 0 : 1));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
