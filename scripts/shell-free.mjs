#!/usr/bin/env node
// devloop shell-free — scans prompt markdown (skill/agent bodies) for shell command literals and
// classifies each against the shell-free allowlist: bare `git`/`gh`, a metacharacter-free
// `node <script>.mjs <args>` call, or (in a consumer repo — not this one) a command the target
// project owns. Everything else is a VIOLATION. A denylist is the wrong shape here: `rm`/`mkdir`/`cp`
// are PowerShell ALIASES whose FLAGS break, not the verb, so a token denylist passes exactly the
// commands that fail under PowerShell 5.1 — the allowlist is the only sound completion criterion.
//
// CITATION vs COMMAND (the citation rule): a command literal quoted as a pattern/example with no
// imperative framing is a citation, not a violation — skip it, don't classify it further. This is a
// genuinely ambiguous prose-classification problem, so the heuristic below is deliberately
// conservative and every call it gets wrong is resolvable IN THE BYTES, not by editing this file:
//
//   SUPPRESSION MARKER — a standalone line `<!-- shell-free: citation -->` forces the very next
//   fenced block or content line to CITATION regardless of the heuristic below; the same marker
//   trailing a content line (after the candidate) forces every candidate on THAT line to CITATION.
//   Drop it next to a misclassified line to fix the call without touching this scanner.
//
//   Absent a marker: a fenced block is a citation when the line(s) immediately introducing it (up to
//   the previous blank line) name it as a pattern/example ("identical at", "the pattern", "must not
//   match", "e.g.", "for example") — otherwise a bare/shell-tagged fence's command-shaped lines are
//   commands ("fenced blocks inside skill step prose = commands"). An inline backtick command
//   word immediately preceded by a third-party possessive — a doc writing "drive's 2a `sed` range" —
//   is a citation: it describes another skill's OWN mechanism, not an instruction to this file's
//   reader. Without that possessive lead-in the same bare verb is a command (the operand test alone
//   would misclassify a bare `cmp`). Both examples are illustrative — no live corpus instance today;
//   shell-free.test.mjs owns the fixtures that pin the rule.
//
// QUOTED CONTENT: a metacharacter inside a quoted argument is inert, not a violation — quoting is
// what neutralizes it (`gh pr list --jq '.[0].url'`'s `[`/`]` is jq's own syntax, not a shell test).
// Single-quoted spans are stripped outright; double-quoted spans are stripped too EXCEPT a `$(` they
// contain is kept, since command substitution still fires inside double quotes.
//
// Node built-ins only. Matches roadmap-lint.mjs's shape: exported function + CLI entry.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// The full candidacy vocabulary: git/gh/node (may resolve ALLOWED) plus every POSIX-utility-as-verb
// violation words below, loop keywords, and the null command. A backtick span or fenced-block line is
// only even CONSIDERED a command literal when its first token is one of these — this is what keeps
// doc notation (`[tdd]`, `covers=[AC-ids]`, `${CLAUDE_PLUGIN_ROOT}/...`, `<slug>` placeholders) out of
// the candidate pool entirely, rather than needing per-notation exceptions later.
const POSIX_VIOLATION_WORDS = new Set([
  'rm', 'mkdir', 'cp', 'mv', 'sed', 'grep', 'awk', 'cat', 'printf', 'date', 'ls', 'cmp', 'mktemp',
  'command', 'touch', 'head', 'tail', 'wc', 'for', 'while', ':',
]);
const LOOP_WORDS = new Set(['for', 'while']);
const COMMAND_WORDS = new Set([...POSIX_VIOLATION_WORDS, 'git', 'gh', 'node']);

const SKIP_FENCE_LANGS = new Set(['markdown', 'md', 'json', 'yaml', 'yml', 'text', 'txt']);
const FENCE_INTRO_CITATION_RE = /\bidentical at\b|\bthe pattern\b|\bmust not match\b|\be\.g\.,?|\bfor example\b/i;
// A command word immediately preceded (within ~2 words) by "<name>'s" is describing that OTHER
// component's own mechanism, not instructing this reader — e.g. "drive's 2a `sed` range" (see the
// header: illustrative, no live corpus instance; shell-free.test.mjs pins it).
const POSSESSIVE_CITATION_RE = /[a-z]+['’]s\s+(?:\S+\s+){0,2}$/i;
const STANDALONE_MARKER_RE = /^<!--\s*shell-free:\s*citation\s*-->$/i;
const TRAILING_MARKER_RE = /<!--\s*shell-free:\s*citation\s*-->/i;
const FENCE_LINE_RE = /^\s*(`{3,})\s*([A-Za-z0-9_-]*)\s*$/;

// Strip notation that LOOKS like a metacharacter but isn't one in this repo's convention:
// `<slug>`/`<n>`/`<path/to/x>` doc placeholders (not `<`/`>` redirects) and `${CLAUDE_PLUGIN_ROOT}`
// plugin-substitution refs (not `{`/`}` brace grouping) — both appear constantly inside otherwise
// clean `node ${CLAUDE_PLUGIN_ROOT}/scripts/x.mjs <args>` candidates, the canonical ALLOWED shape.
function stripNoise(s) {
  return s
    .replace(/<[A-Za-z][\w./-]*>/g, '')
    .replace(/\$\{[^}]*\}/g, '');
}

// Metacharacters INSIDE a quoted argument aren't shell metacharacters at all — quoting is what
// neutralizes them, e.g. `gh ... --jq '.[0].url'`'s `[`/`]` is jq's own filter syntax, not a shell
// test. Single-quoted spans are fully inert in POSIX sh, so strip them outright. Double-quoted spans
// still expand `$( )` (and only that) — keep a literal `$(` marker when one was present
// so an embedded command substitution (`gh pr list --head "$(git branch --show-current)"`) still
// trips the check; everything else in a double-quoted span is inert too.
function stripQuoted(s) {
  let out = s.replace(/'[^']*'/g, "''");
  out = out.replace(/"([^"]*)"/g, (_, inner) => (inner.includes('$(') ? '$(' : ''));
  return out;
}

function findMetachar(s) {
  const m = s.match(/&&|\$\(|[|<>;{}[\]`]/);
  return m ? m[0] : null;
}

// Classify one already-identified command-word-led literal. isCitationCtx short-circuits everything
// else: a citation is never checked against the allowlist, by design.
function classify(literal, isCitationCtx) {
  if (isCitationCtx) return { type: 'CITATION' };

  const trimmed = literal.trim();
  const first = trimmed.split(/\s+/)[0];

  if (first === 'node' && /(^|\s)(-e|--eval)(=|\s|$)/.test(trimmed)) {
    return { type: 'VIOLATION', reason: 'node -e/--eval (inline script needs per-shell quoting)' };
  }

  const mc = findMetachar(stripQuoted(stripNoise(trimmed)));
  if (mc) return { type: 'VIOLATION', reason: `shell metacharacter '${mc}'` };

  if (first === 'git' || first === 'gh') return { type: 'ALLOWED' };

  if (first === 'node') {
    const hasScript = /\.mjs\b|\.js\b/.test(trimmed);
    return hasScript
      ? { type: 'ALLOWED' }
      : { type: 'VIOLATION', reason: 'node call names no <script>.mjs path' };
  }

  if (LOOP_WORDS.has(first)) return { type: 'VIOLATION', reason: `loop keyword '${first}'` };
  if (first === ':') return { type: 'VIOLATION', reason: "null command ':'" };
  if (POSIX_VIOLATION_WORDS.has(first)) {
    return { type: 'VIOLATION', reason: `POSIX utility '${first}' as command word` };
  }

  // Unreachable given the candidacy filter (only COMMAND_WORDS-led literals reach classify()) — kept
  // as a fail-closed default so a future candidacy-vocabulary edit can't silently start allowing.
  return { type: 'VIOLATION', reason: 'unrecognized command word' };
}

// Look backward from a fence-open line (up to the previous blank line, or 4 lines) for citation
// framing in the text that introduces it.
function isFenceCitation(lines, openIdx) {
  let text = '';
  for (let i = openIdx - 1; i >= 0 && i >= openIdx - 4; i--) {
    if (lines[i].trim() === '') break;
    text = `${lines[i]} ${text}`;
  }
  return FENCE_INTRO_CITATION_RE.test(text);
}

function walkFenceLine(raw, lineNo, isCandidate, onCandidate, fenceCitation) {
  const trimmed = raw.trim();
  if (!trimmed) return;
  const first = trimmed.split(/\s+/)[0];
  if (!isCandidate(first)) return;
  onCandidate(trimmed, lineNo, fenceCitation);
}

// Inline code spans are allowed to wrap across physical lines (CommonMark backtick spans span
// newlines) — this repo's own long `git … || { … }` examples do exactly that. Join forward while an
// odd running backtick count leaves a span open, so the pair still closes; stop at a blank line or
// anything fence-shaped so a genuinely unterminated span can't swallow the rest of the file.
function readLogicalLine(lines, i) {
  let text = lines[i];
  let count = (text.match(/`/g) || []).length;
  let end = i;
  const cap = i + 10;
  while (count % 2 !== 0 && end + 1 < lines.length && end < cap) {
    const next = lines[end + 1];
    if (FENCE_LINE_RE.test(next) || next.trim() === '') break;
    end += 1;
    text += ` ${next}`;
    count += (next.match(/`/g) || []).length;
  }
  return { text, end };
}

function walkInlineSpans(raw, lineNo, isCandidate, onCandidate, forceCitation) {
  const lineHasTrailingMarker = TRAILING_MARKER_RE.test(raw);
  const re = /`([^`]+)`/g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    const content = m[1];
    const first = content.trim().split(/\s+/)[0];
    if (!isCandidate(first)) continue;
    const precedingText = raw.slice(0, m.index);
    const isCitation = forceCitation || lineHasTrailingMarker || POSSESSIVE_CITATION_RE.test(precedingText);
    onCandidate(content.trim(), lineNo, isCitation);
  }
}

// Walk every fenced-block command line and backtick inline span in a file (fence-lang skip,
// multi-line span joining, the citation heuristics, and the suppression marker all apply), handing
// each candidate literal to onCandidate(literalText, lineNo, isCitationCtx). `isCandidate(firstWord)`
// gates which spans are even considered — shell-free's own `scan()` below gates on COMMAND_WORDS;
// other scanners (fr-seat-lint.mjs) reuse this walker with their own candidacy. Node builtins only.
export function walkSpans(filePath, isCandidate, onCandidate) {
  const text = fs.readFileSync(filePath, 'utf8');
  const lines = text.split(/\r?\n/);

  let fence = null; // { ticks, scanIt, citation }
  let suppressNext = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const lineNo = i + 1;

    if (STANDALONE_MARKER_RE.test(raw.trim())) {
      suppressNext = true;
      continue;
    }

    if (!fence) {
      const openMatch = raw.match(FENCE_LINE_RE);
      if (openMatch) {
        const ticks = openMatch[1].length;
        const lang = openMatch[2].toLowerCase();
        fence = {
          ticks,
          scanIt: !SKIP_FENCE_LANGS.has(lang),
          citation: suppressNext || isFenceCitation(lines, i),
        };
        suppressNext = false;
        continue;
      }
      const { text: logicalText, end } = readLogicalLine(lines, i);
      walkInlineSpans(logicalText, lineNo, isCandidate, onCandidate, suppressNext);
      suppressNext = false;
      i = end;
      continue;
    }

    const closeMatch = raw.match(/^\s*(`{3,})\s*$/);
    if (closeMatch && closeMatch[1].length >= fence.ticks) {
      fence = null;
      continue;
    }
    if (fence.scanIt) walkFenceLine(raw, lineNo, isCandidate, onCandidate, fence.citation);
  }
}

// Scan one file, returning every classified command-literal candidate (ALLOWED, VIOLATION, and
// CITATION alike) — callers filter to what they need. Node builtins only.
export function scan(filePath) {
  const results = [];
  walkSpans(
    filePath,
    (first) => COMMAND_WORDS.has(first),
    (literal, lineNo, isCitationCtx) => {
      results.push({ file: filePath, line: lineNo, excerpt: literal, ...classify(literal, isCitationCtx) });
    }
  );
  return results;
}

const USAGE = 'usage: shell-free.mjs [--report] <file...>';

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
      if (e.type !== 'VIOLATION') continue;
      violations++;
      console.log(`${file}:${e.line}: VIOLATION: ${e.excerpt}  [${e.reason}]`);
    }
  }

  process.exit(report ? 0 : (violations === 0 ? 0 : 1));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
