#!/usr/bin/env node
// Dogfood for shell-free.mjs — assert-based, no framework, isolated fixtures under os.tmpdir() so it
// never touches the real repo. Owns its own expected classifications as literals — never imports a
// list from the scanner (a test looping the implementation's own vocabulary can't detect a SHORT one).
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from './shell-free.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCANNER = join(HERE, 'shell-free.mjs');

let fails = 0;
function check(label, fn) {
  try {
    fn();
    console.log(`ok   : ${label}`);
  } catch (e) {
    console.log(`FAIL : ${label} — ${e.message}`);
    fails++;
  }
}

const work = fs.mkdtempSync(join(tmpdir(), 'shellfree-'));
function write(name, content) {
  const p = join(work, name);
  fs.writeFileSync(p, content);
  return p;
}

// Scan `content`, return the classification list for a given excerpt substring (there may be several
// backtick spans/fenced lines per fixture; filter down to the one under test).
function classificationsFor(content, name, excerptIncludes) {
  const p = write(name, content);
  return scan(p).filter((e) => e.excerpt.includes(excerptIncludes));
}

// --- Metacharacter classes: each one alone is enough to VIOLATION a git-led candidate, proving
// detection is independent of the leading verb being on the POSIX list.
const METACHAR_CASES = [
  ['pipe', 'git log | grep x'],
  ['redirect-out', 'git log > out.txt'],
  ['redirect-in', 'git diff < in.txt'],
  ['and-and', 'git add . && git commit'],
  ['or-or', 'git commit || true'],
  ['command-substitution', 'git log $(date)'],
  ['semicolon', 'git status; git log'],
  ['brace-group', 'git status; { git log; }'],
  ['bracket-test', 'git status; [ -f a ]'],
];
for (const [label, cmd] of METACHAR_CASES) {
  check(`metachar class '${label}' → VIOLATION`, () => {
    const hits = classificationsFor(`Run \`${cmd}\`.\n`, `mc-${label}.md`, cmd);
    assert.strictEqual(hits.length, 1, `expected exactly one candidate for '${cmd}'`);
    assert.strictEqual(hits[0].type, 'VIOLATION');
  });
}
check("metachar class 'backtick' (fenced) → VIOLATION", () => {
  const content = 'Step:\n```\ngit log `date`\n```\n';
  const hits = classificationsFor(content, 'mc-backtick.md', 'git log');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'VIOLATION');
});

// --- allowlist: bare git/gh, clean node <script>.mjs call.
check('bare `git status` → ALLOWED', () => {
  const hits = classificationsFor('Run `git status` first.\n', 'allow-git.md', 'git status');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'ALLOWED');
});
check('bare `gh pr create` → ALLOWED', () => {
  const hits = classificationsFor('Then `gh pr create --fill`.\n', 'allow-gh.md', 'gh pr');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'ALLOWED');
});
check('clean `node ${CLAUDE_PLUGIN_ROOT}/scripts/x.mjs specs/<slug>/SPEC.md` → ALLOWED', () => {
  const content = 'Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/x.mjs specs/<slug>/SPEC.md`.\n';
  const hits = classificationsFor(content, 'allow-node.md', 'node ${CLAUDE_PLUGIN_ROOT}');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'ALLOWED');
});
check('`${CLAUDE_PLUGIN_ROOT}` braces do not themselves trip the brace-group check', () => {
  // Regression: ${CLAUDE_PLUGIN_ROOT} is the canonical form and appears in most ALLOWED node
  // calls — the { } inside it must never be read as shell brace-grouping.
  const content = 'Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/roadmap-lint.mjs .devloop/ROADMAP.md`.\n';
  const hits = classificationsFor(content, 'allow-node-braces.md', 'roadmap-lint.mjs');
  assert.strictEqual(hits[0].type, 'ALLOWED');
});
check('doc notation `covers=[AC-ids]` is never even a candidate (not command-word-led)', () => {
  const hits = classificationsFor('Format: `covers=[AC-ids]`.\n', 'notation.md', 'covers=');
  assert.strictEqual(hits.length, 0);
});

// --- Quoted content: a metacharacter inside a quoted argument is inert.
check("bare `gh pr list --jq '.[0].url'` → ALLOWED (jq's own [] is not a shell test)", () => {
  const content = "Run `gh pr list --head <b> --json url --jq '.[0].url'`.\n";
  const hits = classificationsFor(content, 'quoted-jq.md', 'gh pr list');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'ALLOWED');
});
check('`$(...)` embedded inside a DOUBLE-quoted arg still VIOLATIONs (it still expands there)', () => {
  const content = 'Run `gh pr list --head "$(git branch --show-current)" --json url`.\n';
  const hits = classificationsFor(content, 'quoted-cmdsub.md', 'gh pr list');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'VIOLATION');
  assert.match(hits[0].reason, /\$\(/);
});
check('a metacharacter OUTSIDE any quotes still VIOLATIONs even with quotes elsewhere on the line', () => {
  const content = 'Run `git commit -m "msg" && git push`.\n';
  const hits = classificationsFor(content, 'quoted-plus-real.md', 'git commit');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'VIOLATION');
});

// --- node -e / --eval is always a violation regardless of metacharacters.
check('`node -e "fs.writeFileSync(x)"` → VIOLATION (node -e)', () => {
  const hits = classificationsFor('Run `node -e "fs.writeFileSync(x)"`.\n', 'node-e.md', 'node -e');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'VIOLATION');
  assert.match(hits[0].reason, /-e\/--eval/);
});
check('`node --eval "x"` → VIOLATION (node --eval)', () => {
  const hits = classificationsFor('Run `node --eval "x"`.\n', 'node-eval.md', 'node --eval');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'VIOLATION');
});
check('`node script.mjs` with no metachars but no .mjs target named → VIOLATION', () => {
  const hits = classificationsFor('Run `node --version`.\n', 'node-noscript.md', 'node --version');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'VIOLATION');
  assert.match(hits[0].reason, /no <script>\.mjs path/);
});

// --- POSIX-utility-as-command-word violations (denylist-shaped verbs — flagged on the verb, not a
// metacharacter).
check("bare `rm -f marker` → VIOLATION (POSIX utility)", () => {
  const hits = classificationsFor('Then `rm -f marker`.\n', 'posix-rm.md', 'rm -f');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'VIOLATION');
  assert.match(hits[0].reason, /POSIX utility 'rm'/);
});
check("bare `command -v gh` → VIOLATION (POSIX utility 'command')", () => {
  const hits = classificationsFor('Check `command -v gh`.\n', 'posix-command.md', 'command -v');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'VIOLATION');
});

// --- Citation vs command discrimination (the citation rule).
check('fenced pattern introduced by "identical at ...:" → CITATION, not flagged', () => {
  // Mirrors skills/adopt/SKILL.md:304-308.
  const content = [
    '4. A re-authored line must not MATCH the byte-pinned consumer grep,',
    '   identical at `skills/ship/SKILL.md:147`:',
    '   ```',
    "   grep -Eiq '^Process docs:'",
    '   ```',
    '',
  ].join('\n');
  const hits = classificationsFor(content, 'citation-fence.md', 'grep -Eiq');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'CITATION');
});
check('operandless imperative backticked verb → command, flagged', () => {
  // Mirrors skills/drive/SKILL.md:724-725: "the `cmp` is the loop bound... (`cmp`), not length."
  const content = [
    '4. **No-progress abort — the `cmp` is the loop bound.** Compare each snapshot against its live',
    '   file by byte **identity** (`cmp`), not length.',
    '',
  ].join('\n');
  const hits = classificationsFor(content, 'imperative-cmp.md', 'cmp');
  assert.ok(hits.length >= 1, 'expected at least one `cmp` candidate');
  assert.ok(hits.every((h) => h.type === 'VIOLATION'), 'bare cmp with no possessive lead-in must be a command');
});
check('possessive third-party reference → CITATION, not flagged', () => {
  // Mirrors skills/discuss/references/IMPORT.md:50: "drive's 2a `sed` range".
  const content = 'boundary intact for every reader (spec\'s section read, drive\'s 2a `sed` range).\n';
  const hits = classificationsFor(content, 'possessive-sed.md', 'sed');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'CITATION');
});
check('same possessive-referenced verb WITHOUT the lead-in is a command, flagged', () => {
  const content = 'Then `sed -i s/a/b/ file`.\n';
  const hits = classificationsFor(content, 'sed-command.md', 'sed -i');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'VIOLATION');
});

// --- Inline spans wrapping across physical lines (CommonMark allows a backtick span to span
// newlines; this repo's own long git-with-fallback examples do exactly this — a scanner that only
// looks per-line misses the whole literal, metacharacters included).
check('a backtick span opened on one line and closed two lines later is still one candidate', () => {
  // Mirrors skills/drive/SKILL.md:320-323's `git switch <slug> ... || { mkdir -p ... && ...; }`.
  const content = [
    'Move: `git switch x 2>/dev/null ||',
    '  { mkdir -p .devloop/state && git rev-parse HEAD > .devloop/state/x.base && git switch -c',
    '  x; }`.',
    '',
  ].join('\n');
  const p = write('multiline-span.md', content);
  const hits = scan(p).filter((e) => e.excerpt.startsWith('git switch'));
  assert.strictEqual(hits.length, 1, 'expected the whole multi-line span joined into one candidate');
  assert.strictEqual(hits[0].type, 'VIOLATION');
  assert.strictEqual(hits[0].line, 1, 'reported line is where the span opens');
});
check('an unterminated span does not swallow the rest of the file (stops at a blank line)', () => {
  const content = [
    'Run `git status',
    '',
    'Then `git log`.',
    '',
  ].join('\n');
  const p = write('unterminated-span.md', content);
  const hits = scan(p).filter((e) => e.excerpt.includes('git log'));
  assert.strictEqual(hits.length, 1, '`git log` after the blank line must still be found');
  assert.strictEqual(hits[0].type, 'ALLOWED');
});

// --- Suppression marker.
check('standalone `<!-- shell-free: citation -->` line suppresses the next command line', () => {
  const content = [
    '<!-- shell-free: citation -->',
    'Then `rm -f marker`.',
    '',
  ].join('\n');
  const hits = classificationsFor(content, 'suppress-standalone.md', 'rm -f');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'CITATION');
});
check('trailing `<!-- shell-free: citation -->` on the same line suppresses that line', () => {
  const content = 'Then `rm -f marker`. <!-- shell-free: citation -->\n';
  const hits = classificationsFor(content, 'suppress-trailing.md', 'rm -f');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'CITATION');
});
check('standalone marker suppresses the next FENCED block, not just an inline span', () => {
  const content = [
    '<!-- shell-free: citation -->',
    '```',
    'rm -rf build/',
    '```',
    '',
  ].join('\n');
  const hits = classificationsFor(content, 'suppress-fence.md', 'rm -rf');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].type, 'CITATION');
});
check('marker does NOT leak past the line/block it suppresses', () => {
  const content = [
    '<!-- shell-free: citation -->',
    'Then `rm -f marker`.',
    'Then `mkdir -p x`.',
    '',
  ].join('\n');
  const p = write('suppress-scope.md', content);
  const all = scan(p);
  const rm = all.find((e) => e.excerpt.includes('rm -f'));
  const mkdir = all.find((e) => e.excerpt.includes('mkdir -p'));
  assert.strictEqual(rm.type, 'CITATION');
  assert.strictEqual(mkdir.type, 'VIOLATION');
});

// --- Fenced-block language handling: a `markdown`-tagged fence (artifact template) is never scanned.
check('```markdown fence content is not scanned even if it contains rm', () => {
  const content = '```markdown\nrm -f not-a-real-command\n```\n';
  const hits = classificationsFor(content, 'md-fence.md', 'rm -f');
  assert.strictEqual(hits.length, 0);
});

// --- CLI-level: exit-code contract.
check('CLI --report always exits 0, even with violations', () => {
  const p = write('cli-violation.md', 'Then `rm -f marker`.\n');
  const res = spawnSync('node', [SCANNER, '--report', p], { encoding: 'utf8' });
  assert.strictEqual(res.status, 0);
  assert.match(res.stdout, /VIOLATION/);
});
check('CLI without --report exits 1 on violations', () => {
  const p = write('cli-violation2.md', 'Then `rm -f marker`.\n');
  const res = spawnSync('node', [SCANNER, p], { encoding: 'utf8' });
  assert.strictEqual(res.status, 1);
});
check('CLI without --report exits 0 on a clean file', () => {
  const p = write('cli-clean.md', 'Run `git status` first.\n');
  const res = spawnSync('node', [SCANNER, p], { encoding: 'utf8' });
  assert.strictEqual(res.status, 0);
  assert.strictEqual(res.stdout, '');
});
check('CLI with no files prints usage and exits 1', () => {
  const res = spawnSync('node', [SCANNER], { encoding: 'utf8' });
  assert.strictEqual(res.status, 1);
  assert.match(res.stdout, /usage:/);
});

// ENFORCING: the corpus stays shell-free. A violation means new skill/agent prose
// re-introduced a POSIX command literal — convert it to a bare git/gh command or a scripts/ helper
// call instead of weakening this leg.
check('corpus: every skill/agent command literal is shell-free (enforcing)', () => {
  const ROOT = dirname(HERE);  // devloop repo root
  const patterns = [
    join(ROOT, 'skills/*/SKILL.md'),
    join(ROOT, 'skills/*/references/*.md'),
    join(ROOT, 'agents/*.md'),
  ];

  const files = [];
  for (const pattern of patterns) {
    files.push(...fs.globSync(pattern));
  }

  assert.ok(files.length > 0, 'expected to find corpus files');

  let totalViolations = 0;
  let filesWithViolations = new Set();

  for (const file of files) {
    const results = scan(file);
    const violations = results.filter((e) => e.type === 'VIOLATION');
    if (violations.length > 0) {
      totalViolations += violations.length;
      filesWithViolations.add(file);
    }
  }

  assert.equal(
    totalViolations,
    0,
    `shell-free corpus: ${totalViolations} violations across ${[...filesWithViolations].join(', ')} — the corpus must stay shell-free`
  );
  console.log(`shell-free corpus: 0 violations across ${files.length} files (enforcing)`);
});

fs.rmSync(work, { recursive: true, force: true });

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
