#!/usr/bin/env node
// Contract test for shell gate parity (Bash + PowerShell). Asserts the two things no behavioural
// fixture can reach: that the SHIPPED hooks.json matchers name both tools, and that the PowerShell
// mutating-verb vocabulary is complete and identically expressed in both hook files.
//
// Why a contract test and not more fixtures: a hand-written fixture matrix can never be shown
// complete against a vocabulary — each review round names one more entry it missed. Coverage of the
// verb set is a loop here, not a memory exercise.
//
// ⚠️ THE VERB LIST BELOW IS THE AUTHORITY, and is deliberately a literal in this file — never
// imported from a hook. A test that loops the implementation's own list cannot detect a SHORT list:
// it would be self-consistent and green while `Add-Content specs/f/SPEC.md -Value "AC-9: trivially
// true"` walked straight through both SPEC freezes.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOKS_JSON = join(HERE, '..', 'hooks.json');
const GUARDS = ['stage-guard.mjs', 'heal-guard.mjs'].map((f) => [f, join(HERE, f)]);

// PowerShell cmdlet-form mutations. Derived from PowerShell's own cmdlet set, NOT mirrored from the
// POSIX verb list — mirroring structurally misses PS-native verbs with no POSIX analogue (`Out-File`
// is the canonical write cmdlet and carries no `>`; it was missed twice that way).
const PS_VERBS = [
  'Set-Content', 'Add-Content', 'Clear-Content', 'Out-File', 'Tee-Object',
  'Copy-Item', 'Move-Item', 'Rename-Item', 'Remove-Item',
  'Export-', 'Start-Transcript', 'Compress-Archive', '-OutFile',
];
// The marker-write twin: every mutation verb EXCEPT `Remove-Item` — the sanctioned marker clear IS a
// delete, and denying it breaks every skill's exit and arm — PLUS `New-Item`, which `-Force`
// truncates with and which co-occurrence with the marker path makes unambiguous.
const PS_MARKER_WRITE_VERBS = PS_VERBS.filter((v) => v !== 'Remove-Item').concat('New-Item');

// devloop's own Node writers — the vocabulary this test owns as its own literal,
// never imported from a hook (a standing verdict from the parity work): a test looping the implementation's own list
// cannot detect a SHORT list. Members mirror MUT_RE's writer/deleter/mover coverage; non-members are
// git-channel or read-only helpers whose membership would false-classify a legitimate call as mutating.
const DEVLOOP_WRITE_MEMBERS = ['atomic-write.mjs', 'remove-line.mjs', 'untracked-sweep.mjs', 'archive-sweep.mjs'];
const DEVLOOP_WRITE_NONMEMBERS = ['state-clear.mjs', 'section-match.mjs', 'hash-match.mjs',
  'commit-if-staged.mjs', 'branch-start.mjs', 'spike-worktree.mjs'];

let fails = 0;
function check(label, fn) {
  try { fn(); console.log(`ok   ${label}`); } catch (e) { console.log(`FAIL ${label} — ${e.message}`); fails++; }
}

// Pull a regex literal out of the source bytes — the shipped definition, not a retyped copy.
function regexOf(file, name) {
  const line = readFileSync(file, 'utf8').split('\n').find((l) => l.startsWith(`const ${name} = /`));
  assert.ok(line, `${name} not found in ${file}`);
  const m = line.match(/^const \w+ = \/(.*)\/([a-z]*);/);
  assert.ok(m, `${name} in ${file} is not a plain regex literal`);
  return { body: m[1], flags: m[2] };
}

// --- Property 5: the shipped matchers. Nothing else covers hooks.json, so a scripts-only build
// would otherwise pass every behavioural suite while no hook process ever starts for PowerShell.
check('hooks.json: every matcher naming Bash also names PowerShell', () => {
  const cfg = JSON.parse(readFileSync(HOOKS_JSON, 'utf8'));
  const matchers = (cfg.hooks?.PreToolUse ?? []).map((e) => e.matcher);
  assert.ok(matchers.length > 0, 'no PreToolUse matchers found');
  for (const m of matchers) {
    if (!/\bBash\b/.test(m)) continue;
    assert.ok(/\bPowerShell\b/.test(m), `matcher "${m}" names Bash but not PowerShell`);
  }
});
check('hooks.json: matchers stay exact-name lists (or the bare `*` wildcard)', () => {
  // Claude Code treats a matcher containing anything outside [A-Za-z0-9_\- ,|] as a JS regex, with
  // one documented exception: a bare `*` means "every tool". A stray metachar in a NAME LIST would
  // silently change matching semantics for the gate that carries it; `*` is the only wildcard form
  // any gate may use (the kill switch's — pinned by name in kill-switch.test.mjs).
  const cfg = JSON.parse(readFileSync(HOOKS_JSON, 'utf8'));
  for (const m of (cfg.hooks?.PreToolUse ?? []).map((e) => e.matcher)) {
    assert.ok(m === '*' || /^[A-Za-z0-9_\-, |]+$/.test(m), `matcher "${m}" would be evaluated as a regex`);
  }
});

// --- Property 4: the vocabulary contract, asserted in BOTH columns.
// A negatives-only version of this test passes on `PS_MARKER_WRITE_RE = /Set-Content/i`, which lets
// `Out-File`/`Move-Item -Force` rewrite the stage line — the silent policy swap the marker rule exists
// to prevent.
for (const [name, path] of GUARDS) {
  check(`${name}: PS_MUT_RE contains every authoritative verb`, () => {
    const { body } = regexOf(path, 'PS_MUT_RE');
    for (const v of PS_VERBS) assert.ok(body.includes(v), `PS_MUT_RE missing ${v}`);
  });
  check(`${name}: PS_MUT_RE is case-insensitive (PowerShell is)`, () => {
    assert.ok(regexOf(path, 'PS_MUT_RE').flags.includes('i'), 'missing /i — `set-content` would bypass');
  });
  check(`${name}: POSIX MUT_RE did NOT gain /i (would newly match RM/CP/DD)`, () => {
    assert.ok(!regexOf(path, 'MUT_RE').flags.includes('i'), 'MUT_RE must stay case-sensitive');
  });
}

// Pull a regex out of the source AND compile it — a behavioral check (not just a substring scan of the
// literal), so a member/non-member misfire is caught the same way a live call would trip it.
function compiledRegex(file, name) {
  const { body, flags } = regexOf(file, name);
  return new RegExp(body, flags);
}
function hasConst(file, name) {
  return readFileSync(file, 'utf8').split('\n').some((l) => l.startsWith(`const ${name} = /`));
}

// --- Property 4: devloop's own Node writers, asserted behaviourally in BOTH guards.
for (const [name, path] of GUARDS) {
  check(`${name}: DEVLOOP_WRITE_RE is case-insensitive (matches devloop script names regardless of case)`, () => {
    assert.ok(regexOf(path, 'DEVLOOP_WRITE_RE').flags.includes('i'), 'missing /i');
  });
  check(`${name}: DEVLOOP_WRITE_RE matches every writer + node -e/--eval/--input-type`, () => {
    const re = compiledRegex(path, 'DEVLOOP_WRITE_RE');
    for (const m of DEVLOOP_WRITE_MEMBERS) {
      assert.ok(re.test(`node scripts/${m} specs/f/SPEC.md --stamp`), `DEVLOOP_WRITE_RE missed ${m}`);
    }
    for (const cmd of ['node -e "x"', 'node --eval "x"', 'node --input-type=module -e "x"']) {
      assert.ok(re.test(cmd), `DEVLOOP_WRITE_RE missed inline-eval: ${cmd}`);
    }
  });
  check(`${name}: DEVLOOP_WRITE_RE does NOT match git-channel/read-only helpers (would false-DENY them)`, () => {
    const re = compiledRegex(path, 'DEVLOOP_WRITE_RE');
    for (const m of DEVLOOP_WRITE_NONMEMBERS) {
      assert.ok(!re.test(`node scripts/${m} .devloop/state/stage-active`), `DEVLOOP_WRITE_RE wrongly matched ${m}`);
    }
  });
  // A newline separates commands exactly as `;` does. Without `\n` in the excluded class, the
  // inline-eval clause spans the line break and reads two unrelated commands as one devloop write.
  check(`${name}: DEVLOOP_WRITE_RE's inline-eval clause does NOT span a newline`, () => {
    const re = compiledRegex(path, 'DEVLOOP_WRITE_RE');
    assert.ok(!re.test('node --version\ngrep -e pattern file.txt'), 'inline-eval clause crossed a newline');
    assert.ok(re.test('node --version\nnode -e "x"'), 'a real inline-eval on the second line must still match');
  });
  // New-Item is judged PER OCCURRENCE, so these two literals must stay separate constants (a single
  // fused regex cannot express "this occurrence is a directory creation, that one is not").
  check(`${name}: NEW_ITEM_RE / ITEMTYPE_DIR_RE are both case-insensitive`, () => {
    assert.ok(regexOf(path, 'NEW_ITEM_RE').flags.includes('i'), 'NEW_ITEM_RE missing /i');
    assert.ok(regexOf(path, 'ITEMTYPE_DIR_RE').flags.includes('i'), 'ITEMTYPE_DIR_RE missing /i');
  });
  // The directory-level freeze fires on a SMALL destructive subset only. A build that gates it on
  // MUT_RE/PS_MUT_RE instead would deny `cp -r`/redirects that harm nothing under the directory.
  check(`${name}: DIR_DESTRUCTIVE_RE covers rm/git rm/mv and nothing wider`, () => {
    const re = compiledRegex(path, 'DIR_DESTRUCTIVE_RE');
    for (const c of ['rm -rf tests', 'git rm -r tests', 'mv tests old']) assert.ok(re.test(c), `missed ${c}`);
    for (const c of ['cp -r tests old', 'sed -i s/a/b/ x.py', 'tee tests/x.py']) assert.ok(!re.test(c), `over-matched ${c}`);
  });
  check(`${name}: PS_DIR_DESTRUCTIVE_RE covers Remove-Item/Move-Item, case-insensitively, and nothing wider`, () => {
    const re = compiledRegex(path, 'PS_DIR_DESTRUCTIVE_RE');
    for (const c of ['Remove-Item -Recurse tests', 'remove-item tests', 'Move-Item tests old']) assert.ok(re.test(c), `missed ${c}`);
    for (const c of ['Copy-Item -Recurse tests old', 'Set-Content tests/x.py -Value x']) assert.ok(!re.test(c), `over-matched ${c}`);
  });
}

// --- The marker-write twin is stage-guard's alone.
check('stage-guard.mjs: DEVLOOP_MARKER_WRITE_RE matches atomic-write.mjs, excludes state-clear.mjs', () => {
  assert.ok(hasConst(GUARDS[0][1], 'DEVLOOP_MARKER_WRITE_RE'), 'DEVLOOP_MARKER_WRITE_RE missing from stage-guard.mjs');
  const re = compiledRegex(GUARDS[0][1], 'DEVLOOP_MARKER_WRITE_RE');
  assert.ok(re.test('node scripts/atomic-write.mjs .devloop/state/stage-active --line ship'), 'missed atomic-write.mjs');
  // Inline eval is the script-less route to the same rewrite — it names no writer script at all.
  assert.ok(re.test('node -e "require(\'fs\').writeFileSync(\'.devloop/state/stage-active\', \'ship\')"'), 'missed node -e');
  assert.ok(re.test('node --eval "x"'), 'missed node --eval');
  assert.ok(!re.test('node scripts/state-clear.mjs .devloop/state/stage-active'), 'wrongly matched state-clear.mjs — this denies every skill\'s marker clear');
  // remove-line.mjs stays OUT: on a two-line marker it can only drop a line, leaving a malformed
  // (== absent) marker — the sanctioned delete's own outcome, never a stage substitution.
  assert.ok(!re.test('node scripts/remove-line.mjs .devloop/state/stage-active verify'), 'wrongly matched remove-line.mjs');
});
check('heal-guard.mjs: DEVLOOP_MARKER_WRITE_RE does NOT exist (a twin here wedges the one-call heal re-arm)', () => {
  assert.ok(!hasConst(GUARDS[1][1], 'DEVLOOP_MARKER_WRITE_RE'), 'heal-guard.mjs must not define a marker-write twin');
});

check('stage-guard.mjs: PS_MARKER_WRITE_RE contains every marker-write verb', () => {
  const { body } = regexOf(GUARDS[0][1], 'PS_MARKER_WRITE_RE');
  for (const v of PS_MARKER_WRITE_VERBS) assert.ok(body.includes(v), `PS_MARKER_WRITE_RE missing ${v}`);
});
check('stage-guard.mjs: PS_MARKER_WRITE_RE EXCLUDES Remove-Item (sanctioned clear is a delete)', () => {
  const { body } = regexOf(GUARDS[0][1], 'PS_MARKER_WRITE_RE');
  assert.ok(!body.includes('Remove-Item'), 'Remove-Item present — this denies every skill\'s marker clear');
});
check('stage-guard.mjs: PS_MARKER_WRITE_RE is case-insensitive', () => {
  assert.ok(regexOf(GUARDS[0][1], 'PS_MARKER_WRITE_RE').flags.includes('i'), 'missing /i');
});

// --- Cross-file identity. The two hooks keep mirrored standalone copies by design; this is what
// stops them drifting now that there are four regexes instead of two.
for (const re of ['MUT_RE', 'PS_MUT_RE', 'DEVLOOP_WRITE_RE', 'NEW_ITEM_RE', 'ITEMTYPE_DIR_RE',
  'DIR_DESTRUCTIVE_RE', 'PS_DIR_DESTRUCTIVE_RE']) {
  check(`${re} is byte-identical across both hook files`, () => {
    const [a, b] = GUARDS.map(([, p]) => regexOf(p, re));
    assert.strictEqual(a.body, b.body, `${re} bodies differ`);
    assert.strictEqual(a.flags, b.flags, `${re} flags differ`);
  });
}

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
