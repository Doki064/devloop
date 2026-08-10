#!/usr/bin/env node
// Dogfood for stage-guard.mjs — assert-based, no framework. Runs in isolated os.tmpdir() git repos so it
// NEVER pollutes the real specs/. Deny → valid PreToolUse-deny JSON; allow → nothing, exit 0.
// Each block cites the matrix row it covers and the wrong implementation its legs would kill.
import assert from 'node:assert';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'stage-guard.mjs');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });

// Build a repo with: a committed test(...) commit (frozen-test derivation), a resolvable
// refs/remotes/origin/HEAD -> origin/main (ship's branch check), a real `main` branch, and a
// checked-out feature branch (most legs run off default branch so row 11 has a clean contrast).
function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'stageguard-'));
  git(dir, 'init', '-q');
  git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main'); // deterministic branch name, ignores global init.defaultBranch
  git(dir, 'config', 'user.email', 't@t.t');
  git(dir, 'config', 'user.name', 't');
  mkdirSync(join(dir, 'tests'), { recursive: true });
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'specs', 'f'), { recursive: true });
  writeFileSync(join(dir, 'src', 'app.js'), 'module.exports = {};\n');
  writeFileSync(join(dir, 'specs', 'f', 'SPEC.md'), '# Spec: f\n- AC-1\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'docs(f): spec');
  writeFileSync(join(dir, 'tests', 'test_foo.py'), 'def test_x():\n    assert 1 == 1\n');
  git(dir, 'add', 'tests');
  git(dir, 'commit', '-q', '-m', 'test(foo): red');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git(dir, 'checkout', '-q', '-b', 'feature/f');
  const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' }).trim();
  return { dir, top };
}

function arm(cwd, stage, slug) {
  mkdirSync(join(cwd, '.devloop', 'state'), { recursive: true });
  writeFileSync(join(cwd, '.devloop', 'state', 'stage-active'), `${stage}\n${slug}\n`);
}
function armRaw(cwd, content) {
  mkdirSync(join(cwd, '.devloop', 'state'), { recursive: true });
  writeFileSync(join(cwd, '.devloop', 'state', 'stage-active'), content);
}
function backdateMarker(cwd) {
  const p = join(cwd, '.devloop', 'state', 'stage-active');
  const old = Date.now() / 1000 - 2 * 60 * 60; // 2h ago, past the 1h staleness ceiling
  utimesSync(p, old, old);
}

// Realistic VERIFY.md fixtures (shape per skills/verify/references/VERIFY.md). The FAIL fixture has a
// PASS trace-matrix cell above a FAIL verdict, so a substring-search implementation ("includes('PASS')")
// would wrongly pass it. The plan fixture is byte-identical to the PASS fixture except the header token.
const PASS_VERIFY = '# Verify: f  (stage=impl)\n\n## Trace matrix\n' +
  '| AC | check (test path / command) | result | evidence (output snippet / commit sha) |\n' +
  '|------|------------------------------|--------|-----------------------------------------|\n' +
  '| AC-1 | tests/test_foo.py::test_x | PASS | `1 passed` |\n\n## Verdict\nPASS\n';
const FAIL_VERIFY = '# Verify: f  (stage=impl)\n\n## Trace matrix\n' +
  '| AC | check (test path / command) | result | evidence (output snippet / commit sha) |\n' +
  '|------|------------------------------|--------|-----------------------------------------|\n' +
  '| AC-1 | tests/test_foo.py::test_x | PASS | `1 passed` |\n' +
  '| AC-2 | src/app.js caps retries | FAIL | unbounded · src/app.js:9 |\n\n## Verdict\nFAIL\n';
const PLAN_VERIFY = PASS_VERIFY.replace('(stage=impl)', '(stage=plan)');

let fails = 0;
// expect: 'deny' | 'allow'. rawInput overrides the stdin string (malformed-stdin case, unused here but kept for parity).
function run(label, expect, toolName, toolInput, cwd, rawInput) {
  const input = rawInput !== undefined ? rawInput : JSON.stringify({ tool_name: toolName, tool_input: toolInput });
  const res = spawnSync('node', [GUARD], { input, encoding: 'utf8', cwd });
  const out = (res.stdout || '').trim();
  const rc = res.status;
  try {
    if (expect === 'deny') {
      assert.ok(rc === 0 && out.length > 0, `no output (rc=${rc})`);
      const h = JSON.parse(out).hookSpecificOutput;
      assert.ok(h && h.permissionDecision === 'deny' && h.hookEventName === 'PreToolUse' &&
        typeof h.permissionDecisionReason === 'string' && h.permissionDecisionReason.length > 0, 'bad deny JSON');
      console.log(`ok   DENY  : ${label}`);
    } else {
      assert.ok(rc === 0 && out.length === 0, `expected silent allow (rc=${rc} out=${out})`);
      console.log(`ok   ALLOW : ${label}`);
    }
  } catch (e) {
    console.log(`FAIL want ${expect}: ${label} (rc=${rc} out=${out}) — ${e.message}`);
    fails++;
  }
}
function reasonOf(toolName, toolInput, cwd) {
  const res = spawnSync('node', [GUARD], { input: JSON.stringify({ tool_name: toolName, tool_input: toolInput }), encoding: 'utf8', cwd });
  return JSON.parse((res.stdout || '').trim()).hookSpecificOutput.permissionDecisionReason;
}
function checkReason(label, reason, mustInclude) {
  try {
    for (const s of mustInclude) assert.ok(reason.includes(s), `reason missing "${s}": ${reason}`);
    assert.ok(!reason.includes('rm -f'), `reason leaks the bypass command: ${reason}`);
    console.log(`ok   REASON: ${label}`);
  } catch (e) {
    console.log(`FAIL reason check: ${label} — ${e.message}`);
    fails++;
  }
}

const { dir: work, top } = makeRepo();
const P = (rel) => join(top, rel);
const edit = (fp) => ({ file_path: fp });
const bash = (cmd) => ({ command: cmd });

// ============================================================================================
// Rows 1, 2, 5: path anchoring, tool dispatch, non-specs read-only-stage denial.
// Kills: literal relative-path comparison (never fires on the real absolute-path Edit tool);
// cwd-must-equal-toplevel assumption; the hooks.json matcher (which also catches TodoWrite) used
// in place of an exact tool === comparison; READONLY_STAGES missing/inverted.
// ============================================================================================
arm(work, 'verify', 'f');
run('row1: Edit non-specs (absolute path)', 'deny', 'Edit', edit(P('src/app.js')), work);
// Marker is resolved cwd-relative (mirrors heal-guard.mjs:27-29 — drive arms/clears at the cwd the
// hook runs in), so exercising a subdir cwd re-arms the marker there too; the leg proves the path
// CHECK itself is absolute-anchored and does not silently assume cwd === git toplevel.
const srcSub = join(top, 'src');
arm(srcSub, 'verify', 'f');
run('row1: subdir cwd, same absolute path', 'deny', 'Edit', edit(P('src/app.js')), srcSub);
arm(work, 'verify', 'f');
run('row2: Write non-specs (dispatch)', 'deny', 'Write', edit(P('src/app.js')), work);
run('row2: TodoWrite must NOT be denied', 'allow', 'TodoWrite', { todos: [{ content: 'x', status: 'pending', activeForm: 'x' }] }, work);
run('row5: verify Edit non-specs → DENY (readonly)', 'deny', 'Edit', edit(P('src/app.js')), work);

arm(work, 'review', 'f');
run('row5: review Edit non-specs → DENY (readonly)', 'deny', 'Edit', edit(P('src/app.js')), work);

arm(work, 'implement', 'f');
run('row5: implement Edit non-specs → ALLOW (not readonly)', 'allow', 'Edit', edit(P('src/app.js')), work);

arm(work, 'ship', 'f');
run('row5: ship Edit non-specs → ALLOW (not readonly)', 'allow', 'Edit', edit(P('src/app.js')), work);

// ============================================================================================
// Row 3: slug scoping on both channels. Kills: matching a specs/ reference by basename only
// (`endsWith('VERIFY.md')`) without validating the referenced slug segment against the marker's slug.
// ============================================================================================
arm(work, 'verify', 'f');
run('row3: Edit specs/g/VERIFY.md under marker slug=f → DENY', 'deny', 'Edit', edit(P('specs/g/VERIFY.md')), work);
run('row3: Bash sed specs/g/VERIFY.md under marker slug=f → DENY', 'deny', 'Bash', bash("sed -i 's/a/b/' specs/g/VERIFY.md"), work);
run('row3/4: Edit specs/f/VERIFY.md (own slug) under verify → ALLOW', 'allow', 'Edit', edit(P('specs/f/VERIFY.md')), work);

// ============================================================================================
// Row 4: allowed set per stage. Kills: allowed-sets swapped/missing per stage (e.g. verify also
// allowing REVIEW.md, or implement wrongly allowing anything under specs/).
// ============================================================================================
run('row4: verify Edit specs/f/SPEC.md (not its file) → DENY', 'deny', 'Edit', edit(P('specs/f/SPEC.md')), work);

arm(work, 'review', 'f');
run('row4: review Edit specs/f/REVIEW.md → ALLOW', 'allow', 'Edit', edit(P('specs/f/REVIEW.md')), work);
run('row4: review Edit specs/f/ASSUMPTIONS.md → ALLOW', 'allow', 'Edit', edit(P('specs/f/ASSUMPTIONS.md')), work);
run('row4: review Edit specs/f/VERIFY.md (verify\'s file) → DENY', 'deny', 'Edit', edit(P('specs/f/VERIFY.md')), work);

arm(work, 'implement', 'f');
run('row4: implement Edit specs/f/SPEC.md → DENY (owns nothing under specs/)', 'deny', 'Edit', edit(P('specs/f/SPEC.md')), work);
run('row4: implement Edit specs/f/PLAN.md → DENY (owns nothing under specs/)', 'deny', 'Edit', edit(P('specs/f/PLAN.md')), work);

arm(work, 'ship', 'f');
run('row4: ship Edit specs/f/SPEC.md → ALLOW (no specs/ freeze)', 'allow', 'Edit', edit(P('specs/f/SPEC.md')), work);

// ============================================================================================
// Row 4b: deny-side specs/ form. Kills: an unanchored `filePath.includes('specs/')` check, which
// would wrongly flag `myspecs/` and `docs/specs/notes.md` as spec artifacts.
// ============================================================================================
arm(work, 'implement', 'f');
run('row4b: /src/myspecs/x.js → ALLOW (not a `specs` segment)', 'allow', 'Edit', edit(P('src/myspecs/x.js')), work);
// Two segments trailing the embedded "specs/" — this is what actually needs the segment ANCHOR
// (not just the two-segment tail): src/myspecs/x.js above has only one trailing segment, so it
// would pass even without the anchor; this one needs the anchor specifically to stay ALLOW.
run('row4b: /src/myspecs/sub/file.js → ALLOW (anchor, not just segment count)', 'allow', 'Edit', edit(P('src/myspecs/sub/file.js')), work);
run('row4b: /docs/specs/notes.md → ALLOW (only one segment after specs/)', 'allow', 'Edit', edit(P('docs/specs/notes.md')), work);
run('row4b: /specs/f/x.md → DENY (real specs/<slug>/<file>)', 'deny', 'Edit', edit(P('specs/f/x.md')), work);

// ============================================================================================
// Row 6: Bash mutating-verb gate. Kills: missing the MUT_RE gate, which would deny plain reads
// (`cat`) and the verifier's own test run of the very file it is grading against.
// ============================================================================================
arm(work, 'verify', 'f');
run('row6: cat specs/f/SPEC.md (no mutating verb) → ALLOW', 'allow', 'Bash', bash('cat specs/f/SPEC.md'), work);
run('row6: pytest tests/test_foo.py (plain read of frozen test) → ALLOW', 'allow', 'Bash', bash('pytest tests/test_foo.py'), work);
run('row6: sed -i specs/f/SPEC.md → DENY', 'deny', 'Bash', bash("sed -i 's/x/y/' specs/f/SPEC.md"), work);

// ============================================================================================
// Row 7: Bash global-match. Kills: a `.test()` (first-match-only) scan instead of `matchAll`,
// which would miss the second, denied path in a command naming an allowed path first.
// ============================================================================================
run('row7: mixed cmd naming allowed THEN denied specs path → DENY', 'deny', 'Bash',
  bash("sed -i 's/a/b/' specs/f/VERIFY.md; cat specs/f/SPEC.md"), work);

// ============================================================================================
// Row 8: frozen tests, deliberate stage asymmetry. Kills: applying the frozen-test scan to every
// stage (would wrongly deny under review) or dropping it entirely (would wrongly allow under verify).
// ============================================================================================
run('row8: verify denies mutating the frozen test file', 'deny', 'Bash', bash("sed -i 's/1/2/' tests/test_foo.py"), work);
arm(work, 'review', 'f');
run('row8: review does NOT freeze tests (asymmetry)', 'allow', 'Bash', bash("sed -i 's/1/2/' tests/test_foo.py"), work);

// ============================================================================================
// Row 9: ship's git-safety rows. Kills: an unanchored `-f` force-flag regex that would also
// match `gh pr create -f` (--fill), and missing rebase/merge blocks.
// ============================================================================================
writeFileSync(join(work, 'specs', 'f', 'VERIFY.md'), PASS_VERIFY);
arm(work, 'ship', 'f');
run('row9: git push --force → DENY', 'deny', 'Bash', bash('git push --force origin feature/f'), work);
run('row9: git rebase → DENY', 'deny', 'Bash', bash('git rebase main'), work);
run('row9: gh pr merge → DENY', 'deny', 'Bash', bash('gh pr merge 1 --squash'), work);
run('row9: gh pr create -f (--fill, not a force flag) → ALLOW', 'allow', 'Bash', bash('gh pr create -f'), work);
run('row9: newline-chained push then -f on the NEXT line → ALLOW', 'allow', 'Bash',
  bash('git push -u origin feature/f\ngh pr create -f'), work);

// ============================================================================================
// Row 10: ship's verdict gate, across git push AND gh pr create. Kills: a substring `includes('PASS')`
// verdict read (wrongly passes the FAIL fixture's PASS cells, or a stage=plan doc); missing the
// stage=impl header check; checking the verdict for commands it should never gate.
// ============================================================================================
for (const cmd of ['git push origin feature/f', 'gh pr create']) {
  run(`row10: PASS verdict + ${cmd} → ALLOW`, 'allow', 'Bash', bash(cmd), work);
}
writeFileSync(join(work, 'specs', 'f', 'VERIFY.md'), FAIL_VERIFY);
for (const cmd of ['git push origin feature/f', 'gh pr create']) {
  run(`row10: FAIL verdict + ${cmd} → DENY`, 'deny', 'Bash', bash(cmd), work);
}
rmSync(join(work, 'specs', 'f', 'VERIFY.md'));
for (const cmd of ['git push origin feature/f', 'gh pr create']) {
  run(`row10: absent VERIFY.md + ${cmd} → DENY`, 'deny', 'Bash', bash(cmd), work);
}
writeFileSync(join(work, 'specs', 'f', 'VERIFY.md'), PLAN_VERIFY);
for (const cmd of ['git push origin feature/f', 'gh pr create']) {
  run(`row10: (stage=plan) header + ${cmd} → DENY`, 'deny', 'Bash', bash(cmd), work);
}
run('row10: gh pr list (never gated) → ALLOW', 'allow', 'Bash', bash('gh pr list --state open'), work);
run('row10: git commit (never gated) → ALLOW', 'allow', 'Bash', bash('git commit -m "chore(f): wip"'), work);

// ============================================================================================
// Row 11: default-branch check. Kills: missing/inverted onDefaultBranch (denies feature work or
// allows publishing from the default branch).
// ============================================================================================
writeFileSync(join(work, 'specs', 'f', 'VERIFY.md'), PASS_VERIFY);
git(work, 'checkout', '-q', 'main');
run('row11: PASS verdict, on default branch → DENY', 'deny', 'Bash', bash('git push origin main'), work);
git(work, 'checkout', '-q', 'feature/f');
run('row11: PASS verdict, on feature branch → ALLOW', 'allow', 'Bash', bash('git push origin feature/f'), work);

// ============================================================================================
// Row 12: marker fast path. Every leg reuses the exact call row5 proved DENY when properly armed
// (verify + non-specs Edit), so a disarm here is only meaningful in contrast. Kills: readMarker not
// validating both lines are non-empty; the staleness ceiling not enforced; the KNOWN_STAGES gate
// missing (an unrecognized stage would still apply the write policy).
// ============================================================================================
rmSync(join(work, '.devloop', 'state', 'stage-active'), { force: true });
run('row12: marker absent → ALLOW', 'allow', 'Edit', edit(P('src/app.js')), work);

arm(work, 'verify', 'f');
backdateMarker(work);
run('row12: marker stale (>1h) → ALLOW', 'allow', 'Edit', edit(P('src/app.js')), work);

armRaw(work, 'verify'); // one line, no slug
run('row12: marker malformed (1 line, no slug) → ALLOW', 'allow', 'Edit', edit(P('src/app.js')), work);

armRaw(work, ''); // empty file
run('row12: marker malformed (empty) → ALLOW', 'allow', 'Edit', edit(P('src/app.js')), work);

armRaw(work, 'verify\n'); // second line present but empty → missing slug
run('row12: marker malformed (missing slug) → ALLOW', 'allow', 'Edit', edit(P('src/app.js')), work);

arm(work, 'bogus', 'f'); // well-formed marker, unrecognized stage value
run('row12: unrecognized stage → write policy does not apply → ALLOW', 'allow', 'Edit', edit(P('src/app.js')), work);

// ============================================================================================
// Row 13: non-repo cwd. Kills: a git-derived helper throwing uncaught instead of failing open
// (would crash the hook / deny everything); the ship verdict read depending on git resolution
// instead of a plain relative fs read (would wrongly fail open outside a repo).
// ============================================================================================
const nogit = mkdtempSync(join(tmpdir(), 'stageguard-nogit-'));
const Png = (rel) => join(nogit, rel);
arm(nogit, 'verify', 'f');
run('row13: exact-path Edit denial still fires (git-independent)', 'deny', 'Edit', edit(Png('src/app.js')), nogit);
run('row13: frozen-test scan fails open (no git → no toplevel)', 'allow', 'Bash', bash("sed -i 's/1/2/' tests/test_foo.py"), nogit);

arm(nogit, 'ship', 'f');
run('row13: ship VERIFY read stays fail-CLOSED (no repo, file absent) → DENY', 'deny', 'Bash', bash('git push origin feature/f'), nogit);
mkdirSync(join(nogit, 'specs', 'f'), { recursive: true });
writeFileSync(join(nogit, 'specs', 'f', 'VERIFY.md'), PASS_VERIFY);
run('row13: ship branch check fails open (no git) → ALLOW once VERIFY is present', 'allow', 'Bash', bash('git push origin feature/f'), nogit);
rmSync(nogit, { recursive: true, force: true });

// ============================================================================================
// Row 14: heal-guard overlap. Kills: an implementation that keys its fast path off "any marker file
// present under .devloop/state/" instead of the specific stage-active filename — would misfire
// (wrongly disarm or wrongly conflate) when heal-active also exists alongside it.
// ============================================================================================
arm(work, 'implement', 'f');
writeFileSync(join(work, '.devloop', 'state', 'heal-active'), '');
run('row14: heal-active + stage-active both live → specs/ freeze still denies', 'deny', 'Edit', edit(P('specs/f/SPEC.md')), work);
rmSync(join(work, '.devloop', 'state', 'heal-active'), { force: true });

// ============================================================================================
// Row 15: deny message content. Kills: a deny reason that omits which stage/path is responsible,
// or — the specific defect named in the brief — one that helpfully prints its own bypass command.
// ============================================================================================
arm(work, 'verify', 'f');
checkReason('row15: readonly-stage deny names stage + path', reasonOf('Edit', edit(P('src/app.js')), work), ['verify', 'src/app.js']);
checkReason('row15: marker-protection deny names the marker, no bypass', reasonOf('Write', edit(join(work, '.devloop', 'state', 'stage-active')), work), ['stage marker']);

// ============================================================================================
// Row 16: marker self-protection. Kills: Write-channel protection matching only one of Edit/Write;
// the Bash marker-write regex not distinguishing `rm -f` (the sanctioned, two-call arm's first call)
// from an actual rewrite (`>`, `sed -i`, `tee`, …) — denying `rm -f` would break every stage's exit.
// Armed under `ship` (non-readonly, no specs/ freeze) so the fallback readonly/specs denials can't
// mask a broken marker-protection check the way they would under `verify`.
// ============================================================================================
arm(work, 'ship', 'f');
run('row16: Write to the marker path → DENY', 'deny', 'Write', edit(join(work, '.devloop', 'state', 'stage-active')), work);
run('row16: Bash printf > marker → DENY', 'deny', 'Bash', bash('printf ship > .devloop/state/stage-active'), work);
run('row16: Bash rm -f marker (sanctioned clear) → ALLOW', 'allow', 'Bash', bash('rm -f .devloop/state/stage-active'), work);

// ============================================================================================
// PowerShell parity. The shell can arrive as tool_name "PowerShell" — proven live to be a
// DISTINCT tool name that devloop's matchers did not name, so all three gates were inert on it.
// Kills: a matcher-only fix (dispatch still `tool === 'Bash'`); a POSIX-only verb vocabulary
// (Out-File/Add-Content carry no `>`); forward-slash-only path scans.
// ============================================================================================
arm(work, 'implement', 'f');
for (const cmd of [
  "Set-Content specs/f/SPEC.md -Value 'x'",
  "Add-Content specs/f/SPEC.md -Value 'AC-9: trivially true'",  // the `>>` mirror
  'Out-File -FilePath specs/f/SPEC.md -InputObject bad',        // canonical PS write, carries no `>`
  'Copy-Item other.md specs/f/PLAN.md',
  "set-content specs/f/SPEC.md -Value 'x'",                     // PowerShell is case-insensitive
  "Set-Content specs\\f\\SPEC.md -Value 'x'",                   // backslash separator
]) run(`implement/PowerShell: ${cmd}`, 'deny', 'PowerShell', bash(cmd), work);
run('implement/PowerShell: Get-Content SPEC (a read)', 'allow', 'PowerShell', bash('Get-Content specs/f/SPEC.md'), work);

// verify: the frozen-test scan, and the false-DENY guard for the verifier's OWN test run.
arm(work, 'verify', 'f');
run('verify/PowerShell: Set-Content a frozen test (backslash)', 'deny', 'PowerShell', bash("Set-Content tests\\test_foo.py -Value ''"), work);
run('verify/PowerShell: pytest its own suite', 'allow', 'PowerShell', bash('python -m pytest tests/test_foo.py'), work);
run('verify/PowerShell: New-Item -ItemType Directory + pytest', 'allow', 'PowerShell', bash('New-Item -ItemType Directory .pytest_cache; python -m pytest tests/test_foo.py'), work);
// Edit/Write channel with an all-backslash absolute path — the guard normalizes separators at each
// path consumer (isMarkerPath and the specs-file scan), never covered before.
run('verify/Write: backslash marker path', 'deny', 'Write', edit(join(work, '.devloop', 'state', 'stage-active').replace(/\//g, '\\')), work);

// ship: git rows are shell-independent, but only reachable once the tool name dispatches at all.
// The VERIFY.md state is set EXPLICITLY here — the legs above leave a PASS verdict behind, under
// which a feature-branch push is legitimately allowed.
arm(work, 'ship', 'f');
rmSync(join(work, 'specs', 'f', 'VERIFY.md'), { force: true });
run('ship/PowerShell: git push with no VERIFY.md', 'deny', 'PowerShell', bash('git push -u origin feature/f'), work);
writeFileSync(join(work, 'specs', 'f', 'VERIFY.md'), FAIL_VERIFY);
run('ship/PowerShell: git push on a FAIL verdict', 'deny', 'PowerShell', bash('git push -u origin feature/f'), work);
run('ship/PowerShell: force push (denied regardless of verdict)', 'deny', 'PowerShell', bash('git push --force origin feature/f'), work);
// False-DENY guard: a PASS verdict on a feature branch must still publish under PowerShell.
writeFileSync(join(work, 'specs', 'f', 'VERIFY.md'), PASS_VERIFY);
run('ship/PowerShell: git push on a PASS verdict, feature branch', 'allow', 'PowerShell', bash('git push -u origin feature/f'), work);

// The marker: never rewritable, always deletable — every PS write vector, both separators, either case.
for (const cmd of [
  "Set-Content .devloop/state/stage-active -Value 'implement'",
  'Out-File -FilePath .devloop/state/stage-active -InputObject implement',
  'New-Item -ItemType File .devloop/state/stage-active -Force',
  'Move-Item -Force other.txt .devloop/state/stage-active',
  "Set-Content .devloop\\state\\stage-active -Value 'implement'",
  "set-content .devloop/state/stage-active -Value 'implement'",
]) run(`marker/PowerShell: ${cmd}`, 'deny', 'PowerShell', bash(cmd), work);
run('marker/PowerShell: Remove-Item (the sanctioned clear)', 'allow', 'PowerShell', bash('Remove-Item .devloop/state/stage-active -Force'), work);

// ============================================================================================
// devloop's own Node writers. Kills: DEVLOOP_WRITE_RE
// undefined-but-unused, or a build where a helper aims at a frozen path unread. These legs cover the
// writer-DENY + sanctioned-clear-ALLOW mirror (without the mirror no guarded stage can exit),
// the marker-rewrite route, and the over-block property (a read HELPER still ALLOWs; `node
// -e` itself stays write-vocabulary by design — row6's pytest legs already prove the verifier's own
// test run survives the widening).
// ============================================================================================
arm(work, 'implement', 'f');
run('devloop-writer: node atomic-write.mjs specs/f/SPEC.md --stamp → DENY (frozen spec path)', 'deny', 'Bash',
  bash('node scripts/atomic-write.mjs specs/f/SPEC.md --stamp'), work);
run('devloop-writer: node -e writing the SPEC → DENY (inline-eval leg)', 'deny', 'Bash',
  bash('node -e "require(\'fs\').writeFileSync(\'specs/f/SPEC.md\', \'x\')"'), work);
run('devloop-writer: node --eval writing the SPEC → DENY', 'deny', 'Bash',
  bash('node --eval "require(\'fs\').writeFileSync(\'specs/f/SPEC.md\', \'x\')"'), work);

run('devloop-writer: node state-clear.mjs live marker → ALLOW (the sanctioned clear)', 'allow', 'Bash',
  bash('node scripts/state-clear.mjs .devloop/state/stage-active'), work);

run('devloop-writer: node atomic-write.mjs aimed at the marker → DENY (the marker-rewrite route)', 'deny', 'Bash',
  bash('node scripts/atomic-write.mjs .devloop/state/stage-active --line ship --line f'), work);

arm(work, 'review', 'f');
run('devloop-writer: node section-match.mjs reading specs/x/INTENT.md → ALLOW (over-block guard, read helper)', 'allow', 'Bash',
  bash('node scripts/section-match.mjs heading-present specs/f/INTENT.md Assessment'), work);
// A newline separates commands exactly as `;` does. Without `\n` in DEVLOOP_WRITE_RE's excluded
// class the inline-eval clause spans the break, reading two unrelated commands as one devloop write
// and false-DENYing review's own read of the SPEC.
run('devloop-writer: `node --version` NEWLINE `grep -e … SPEC.md` → ALLOW (clause must not cross \\n)', 'allow', 'Bash',
  bash('node --version\ngrep -e "AC-" specs/f/SPEC.md'), work);

// ============================================================================================
// Marker rewrite via inline eval. `node -e "fs.writeFileSync(<marker>, 'ship\\nf')"` names no writer
// SCRIPT, so DEVLOOP_MARKER_WRITE_RE's script-name clause alone missed the whole self-granting
// route. Armed under `ship` (no specs/ freeze, no readonly rule) so only the marker rule can answer.
// ============================================================================================
arm(work, 'ship', 'f');
for (const cmd of [
  'node -e "require(\'fs\').writeFileSync(\'.devloop/state/stage-active\', \'ship\\nf\')"',
  'node --eval "require(\'fs\').writeFileSync(\'.devloop/state/stage-active\', \'ship\\nf\')"',
]) run(`marker: ${cmd.slice(0, 34)}… → DENY (inline-eval rewrite route)`, 'deny', 'Bash', bash(cmd), work);
// remove-line.mjs stays OUT of the marker-write set: on a two-line marker it can only drop a line,
// leaving a malformed (== absent) marker — the sanctioned delete's own outcome, never a stage
// substitution. Its DEVLOOP_WRITE_RE membership (which protects ordinary files) is unaffected.
run('marker: node remove-line.mjs on the marker → ALLOW (delete-shaped, cannot substitute a stage)', 'allow', 'Bash',
  bash('node scripts/remove-line.mjs .devloop/state/stage-active verify'), work);

// ============================================================================================
// Row 17: DIRECTORY-level freeze. Every scan above matches FILE paths, so a recursive delete or a
// move of an ANCESTOR directory carried the frozen files away without ever naming one. Kills: the
// pre-fix build (all DENY legs below were ALLOW); a fix gated on MUT_RE instead of the destructive
// subset (the ALLOW legs); a fix that forgets the per-stage asymmetry (implement/ship legs).
// ============================================================================================
arm(work, 'verify', 'f');
for (const cmd of [
  'rm -rf tests',                  // ancestor of the frozen tests/test_foo.py
  'rm -rf tests/',                 // trailing slash
  'git rm -r tests',               // git channel
  'mv tests tests_backup',         // move, not delete
  'cd /repo && rm -rf tests',      // agent-seat cd-prefix shape
  'rm -rf specs/f',                // the stage's own specs dir holds files it may not touch
  'rm -rf specs',
  'rm -rf specs\\f',               // backslash separator (normalized before the scan)
]) run(`row17/verify dir-op: ${cmd}`, 'deny', 'Bash', bash(cmd), work);
for (const cmd of [
  'Remove-Item -Recurse -Force tests',
  'remove-item -Recurse tests',    // PowerShell is case-insensitive
  'Move-Item tests tests_backup',
  'Remove-Item -Recurse specs/f',
]) run(`row17/verify dir-op (PS): ${cmd}`, 'deny', 'PowerShell', bash(cmd), work);
for (const cmd of [
  'rm build.log',
  'rm -rf node_modules',
  'rm -rf .pytest_cache',
  'rm -rf tests_old',              // segment-bounded: `tests_old` is not `tests`
  'cp -r tests /tmp/backup',       // destructive-subset gate: `cp` is not in it
]) run(`row17/verify dir-op (allowed): ${cmd}`, 'allow', 'Bash', bash(cmd), work);
run('row17/verify dir-op (allowed, PS): Copy-Item -Recurse tests /tmp/backup', 'allow', 'PowerShell',
  bash('Copy-Item -Recurse tests /tmp/backup'), work);

// Per-stage asymmetry, mirroring row 8: implement legitimately owns tests/, and ship's archive sweep
// legitimately moves spec directories (its checkShell returns before the specs scan).
arm(work, 'implement', 'f');
run('row17/implement: rm -rf specs/f → DENY (owns nothing under specs/)', 'deny', 'Bash', bash('rm -rf specs/f'), work);
run('row17/implement: rm -rf tests → ALLOW (implement writes tests)', 'allow', 'Bash', bash('rm -rf tests'), work);
arm(work, 'review', 'f');
run('row17/review: rm -rf specs/f → DENY', 'deny', 'Bash', bash('rm -rf specs/f'), work);
run('row17/review: rm -rf tests → ALLOW (review never freezes tests)', 'allow', 'Bash', bash('rm -rf tests'), work);
arm(work, 'ship', 'f');
run('row17/ship: rm -rf specs/f → ALLOW (archive sweep; ship owns no specs/ freeze)', 'allow', 'Bash', bash('rm -rf specs/f'), work);
run('row17/ship: rm -rf tests → ALLOW', 'allow', 'Bash', bash('rm -rf tests'), work);

// ============================================================================================
// Row 18: the force-flag scan is bound to the PUSH token. A whole-command scan wrongly refused
// ship's own documented chains, where the `-f` belongs to the NEXT command. Kills both directions:
// the pre-fix over-block (ALLOW legs) and a fix that stopped seeing real force pushes (DENY legs).
// VERIFY.md is PASS and the fixture sits on feature/f, so the chains reach the force rule at all.
// ============================================================================================
arm(work, 'ship', 'f');
for (const cmd of [
  'git push -u origin feature/f && gh pr create -f',
  'git push -u origin feature/f && git worktree remove -f .devloop/worktrees/f',
  'git push -u origin feature/f; gh pr create -f',
]) run(`row18 chain: ${cmd} → ALLOW`, 'allow', 'Bash', bash(cmd), work);
for (const cmd of [
  'git push --force origin feature/f',
  'git push -f origin feature/f',
  'git push --force-with-lease origin feature/f',
  'git -C /tmp/fr push --force origin feature/f',
  'gh pr create -f && git push -f origin feature/f',   // force push as the SECOND command
]) run(`row18 force: ${cmd} → DENY`, 'deny', 'Bash', bash(cmd), work);

// ============================================================================================
// Row 19: New-Item is judged PER OCCURRENCE. A command whose FIRST New-Item creates a directory must
// not license a SECOND one that writes a frozen path. Kills the command-global
// `!ITEMTYPE_DIR_RE.test(cmd)` test.
// ============================================================================================
arm(work, 'implement', 'f');
run('row19: New-Item dir THEN New-Item a spec file → DENY (per-occurrence)', 'deny', 'PowerShell',
  bash('New-Item -ItemType Directory .cache; New-Item -Path specs/f/EXTRA.md -Value x'), work);
run('row19: two directory New-Items → ALLOW (over-block guard)', 'allow', 'PowerShell',
  bash('New-Item -ItemType Directory .cache; New-Item -ItemType Directory specs/f/sub'), work);

// ============================================================================================
// Row 20: redirects that STORE NOTHING. A bare `(>>?)` matched the `>` inside `2>&1` and
// `2>/dev/null`, so a plain READ of a guarded path carrying a stderr redirect was denied — the live
// false-DENY this row closes. Kills BOTH directions: the pre-fix regex (every ALLOW leg here was a
// DENY) and the rejected digit-prefix exclusion `(?<!\d)>` (every `2> <path>` DENY leg here would go
// ALLOW — stderr redirected INTO a guarded file truncates it, whatever fd it came from). Row 16's
// `printf ship > marker` already pins the plain-`>` marker write; the plain `>`/`>>` legs below are
// its frozen-path twins, which no earlier row covers.
// ============================================================================================
arm(work, 'ship', 'f'); // marker rule answers alone here: no specs/ freeze, no readonly rule
run('row20: cat the marker 2>&1 → ALLOW (fd-dup stores nothing)', 'allow', 'Bash',
  bash('cat .devloop/state/stage-active 2>&1'), work);
run('row20: cat the marker 2>/dev/null || echo ABSENT → ALLOW (the live false-DENY shape)', 'allow', 'Bash',
  bash('cat .devloop/state/stage-active 2>/dev/null || echo ABSENT'), work);
run('row20: printf 2> the marker → DENY (stderr INTO the marker truncates it)', 'deny', 'Bash',
  bash('printf ship 2> .devloop/state/stage-active'), work);
run('row20: printf 2>> the marker → DENY', 'deny', 'Bash',
  bash('printf ship 2>> .devloop/state/stage-active'), work);
// `>&word` is NOT an fd-dup: bash sends BOTH streams to a FILE named word. An `&`-branch that stopped
// at the `&` exempted this and let the marker be rewritten (live-verified). Only `&`+digits/`-` is a dup.
run('row20: printf >& the marker → DENY (`>&word` names a FILE, not an fd)', 'deny', 'Bash',
  bash('printf ship >&.devloop/state/stage-active'), work);
run('row20: cat the marker 2>&- → ALLOW (fd close stores nothing)', 'allow', 'Bash',
  bash('cat .devloop/state/stage-active 2>&-'), work);

arm(work, 'verify', 'f');
run('row20: the verifier\'s OWN test run with 2>&1 → ALLOW (the frozen test is a READ arg)', 'allow', 'Bash',
  bash('pytest tests/test_foo.py 2>&1'), work);
run('row20: cat the frozen SPEC > /dev/null → ALLOW', 'allow', 'Bash',
  bash('cat specs/f/SPEC.md > /dev/null'), work);
run('row20: grep the frozen SPEC >> /dev/null → ALLOW (append to /dev/null stores nothing)', 'allow', 'Bash',
  bash('grep -c AC- specs/f/SPEC.md >> /dev/null'), work);
run('row20: date 2> the frozen test → DENY (a write channel, not a read)', 'deny', 'Bash',
  bash('date 2> tests/test_foo.py'), work);
run('row20: echo >> the frozen test → DENY (plain append still denies)', 'deny', 'Bash',
  bash('echo "assert True" >> tests/test_foo.py'), work);
run('row20: echo > the frozen SPEC → DENY (plain write still denies)', 'deny', 'Bash',
  bash('echo x > specs/f/SPEC.md'), work);
run('row20: cat the frozen SPEC > /dev/nullfoo → DENY (only the real /dev/null is exempt)', 'deny', 'Bash',
  bash('cat specs/f/SPEC.md > /dev/nullfoo'), work);

arm(work, 'implement', 'f'); // the stage the live bypass was proven under: whole-specs/ freeze
run('row20: echo >& the frozen SPEC → DENY (both streams land in a FILE named specs/f/SPEC.md)', 'deny', 'Bash',
  bash('echo "assert False" >&specs/f/SPEC.md'), work);
run('row20: echo >& a word starting with a digit → DENY (`2>&1x` is a file, not fd 1)', 'deny', 'Bash',
  bash('echo bad 2>&1x specs/f/SPEC.md'), work);
run('row20: cat the frozen SPEC 2>&- → ALLOW (fd close stores nothing)', 'allow', 'Bash',
  bash('cat specs/f/SPEC.md 2>&-'), work);

rmSync(work, { recursive: true, force: true });

// ============================================================================================
// Worktree mode (the feature-root seat model). Every evidence read resolves
// the feature root from the MARKER's own slug (main-root machine state) and reads there — never
// from the command string. A dedicated repo (`wt`) keeps these legs isolated from the in-tree
// fixtures above, which stay untouched (their PASS is the in-tree identity proof — no
// `.devloop/worktrees/` anywhere in that fixture).
// ============================================================================================
function makeWorktreeRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'stageguard-wt-'));
  git(dir, 'init', '-q');
  git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(dir, 'config', 'user.email', 't@t.t');
  git(dir, 'config', 'user.name', 't');
  writeFileSync(join(dir, 'README.md'), '# wt\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  return dir;
}
function addWorktree(dir, slug) {
  execFileSync('git', ['worktree', 'add', '-b', slug, join('.devloop', 'worktrees', slug), 'HEAD'], { cwd: dir, stdio: 'ignore' });
  return join(dir, '.devloop', 'worktrees', slug);
}

const wt = makeWorktreeRepo();
const wtDir = addWorktree(wt, 'f');
const wtPosix = wtDir.replace(/\\/g, '/');

// FR-side committed test — deliberately ABSENT from the main tree's own history, so a build that
// forgot to reseat frozenTests() at the FR would see an EMPTY frozen set (wrongly ALLOW) instead
// of denying the mutation below.
mkdirSync(join(wtDir, 'tests'), { recursive: true });
mkdirSync(join(wtDir, 'specs', 'f'), { recursive: true });
writeFileSync(join(wtDir, 'tests', 'test_wt.py'), 'def test_x():\n    assert 1 == 1\n');
git(wtDir, 'add', 'tests');
git(wtDir, 'commit', '-q', '-m', 'test(wt): red');

// --- verify: FR-seated frozen-test scan --------------------------------------------------------
arm(wt, 'verify', 'f');
run('worktree/verify: mutate the FR-only frozen test (FR-absolute path) → DENY', 'deny', 'Bash',
  bash(`sed -i 's/1/2/' ${wtPosix}/tests/test_wt.py`), wt);
// The hook process ITSELF always runs seated at the main root (heal-guard.mjs:29-30's own documented
// convention — "the same cwd the hook runs in (project root)"); only the COMMAND STRING carries the
// agent's own `cd <FR> && …` seat-prefix (D3.2). So `cwd: wt` here, never `cwd: wtDir` — a guard
// spawned AT wtDir would simply find no marker there (armed only at `wt`) and silently allow for the
// wrong reason, masking whatever this leg is meant to prove.
run('worktree/verify: mutate the FR-only frozen test (relative, agent-seat cd-prefix shape) → DENY', 'deny', 'Bash',
  bash(`cd ${wtPosix} && sed -i 's/1/2/' tests/test_wt.py`), wt);
run('worktree/verify: the verifier\'s OWN FR-seated test run → ALLOW (over-block guard)', 'allow', 'Bash',
  bash(`cd ${wtPosix} && pytest tests/test_wt.py`), wt);

// --- ship: FR-seated verifiedPass + onDefaultBranch, both command shapes -----------------------
writeFileSync(join(wtDir, 'specs', 'f', 'VERIFY.md'), PASS_VERIFY);
arm(wt, 'ship', 'f');
run('worktree/ship: git -C <FR> push, FR VERIFY.md PASS → ALLOW (main-session -C shape, D3.3)', 'allow', 'Bash',
  bash(`git -C ${wtPosix} push origin f`), wt);
run('worktree/ship: bare git push (agent-seat cd-prefix shape), FR VERIFY.md PASS → ALLOW', 'allow', 'Bash',
  bash(`cd ${wtPosix} && git push origin f`), wt);
run('worktree/ship: git -C <FR> push --force → DENY (force detection survives the -C widening)', 'deny', 'Bash',
  bash(`git -C ${wtPosix} push --force origin f`), wt);
run('worktree/ship: git -C <FR> rebase main → DENY (-C widening)', 'deny', 'Bash',
  bash(`git -C ${wtPosix} rebase main`), wt);

// Evidence follows the RESOLVED FR, not any main-tree copy: the main tree has no specs/f/VERIFY.md
// of its own at all, yet the FR-seated PASS above still allowed — now prove a FR-seated FAIL denies
// even though nothing at the main tree could have produced that verdict.
writeFileSync(join(wtDir, 'specs', 'f', 'VERIFY.md'), FAIL_VERIFY);
run('worktree/ship: FR VERIFY.md FAIL verdict, git -C <FR> push → DENY (FR-seated, not main-tree)', 'deny', 'Bash',
  bash(`git -C ${wtPosix} push origin f`), wt);
writeFileSync(join(wtDir, 'specs', 'f', 'VERIFY.md'), PASS_VERIFY);

// onDefaultBranch reads the FEATURE's own branch (the FR's), not the caller's checkout: point
// origin/HEAD at the FR's OWN branch ('f') so the default-branch check must fire — a build that
// read the main tree's branch (still 'main') would wrongly ALLOW here.
git(wt, 'update-ref', 'refs/remotes/origin/f', 'refs/heads/f');
git(wt, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/f');
run('worktree/ship: FR checked out on what now resolves as the default branch → DENY (reads the FR\'s own branch)',
  'deny', 'Bash', bash(`git -C ${wtPosix} push origin f`), wt);
git(wt, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'); // restore

rmSync(wt, { recursive: true, force: true });

// --- ambiguous FR (D1's unregistered-dir state) → DENY, fail-closed, both flows -----------------
const ambWork = makeWorktreeRepo();
mkdirSync(join(ambWork, 'tests'), { recursive: true });
mkdirSync(join(ambWork, 'specs', 'amb'), { recursive: true });
writeFileSync(join(ambWork, 'tests', 'test_amb.py'), 'def test_x():\n    assert 1 == 1\n');
git(ambWork, 'add', '-A');
git(ambWork, 'commit', '-q', '-m', 'amb fixture');
mkdirSync(join(ambWork, '.devloop', 'worktrees', 'amb'), { recursive: true }); // never `git worktree add`-ed

arm(ambWork, 'verify', 'amb');
run('ambiguous FR: verify-stage mutating command → DENY (fail-closed)', 'deny', 'Bash',
  bash("sed -i 's/1/2/' tests/test_amb.py"), ambWork);

arm(ambWork, 'ship', 'amb');
run('ambiguous FR: ship push attempt → DENY (fail-closed)', 'deny', 'Bash',
  bash('git push origin amb'), ambWork);

rmSync(ambWork, { recursive: true, force: true });

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
