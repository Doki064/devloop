#!/usr/bin/env node
// Dogfood for tdd-gate.mjs — assert-based, no framework. Runs in an isolated os.tmpdir() git repo so it
// NEVER pollutes the real specs/ (a committed fixture PLAN would make the live hook treat `foo` as a
// real tdd scope forever). Deny → valid PreToolUse-deny JSON; allow → nothing, exit 0.
import assert from 'node:assert';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = join(dirname(fileURLToPath(import.meta.url)), 'tdd-gate.mjs');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });

function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'tddgate-'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@t.t');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'init');
  return dir;
}

// Fixture: two features, so `foo` is unambiguously one tdd task and `bar` one standard task.
const work = makeRepo();
mkdirSync(join(work, 'specs', 'fix'), { recursive: true });
const canary = join(work, 'specs', 'fix', 'PLAN.md');
writeFileSync(canary,
  '# Plan: fix\n## Tasks\n' +
  '- **T1** [tdd] scope=`foo` deps=[] covers=[AC-1]: behavior\n' +
  '- **T2** [standard] scope=`bar` deps=[] covers=[AC-2]: config\n');

let fails = 0;
// feed <expect> <command> <cwd>; a canary file proves the fast path never reads the fixture.
function run(expect, cmd, cwd = work) {
  const res = spawnSync('node', [GATE], {
    input: JSON.stringify({ tool_input: { command: cmd } }), encoding: 'utf8', cwd,
  });
  const out = (res.stdout || '').trim();
  const rc = res.status;
  try {
    if (expect === 'deny') {
      assert.ok(rc === 0 && out.length > 0, `no output (rc=${rc})`);
      const h = JSON.parse(out).hookSpecificOutput;
      assert.ok(h && h.permissionDecision === 'deny' && h.hookEventName === 'PreToolUse' &&
        typeof h.permissionDecisionReason === 'string' && h.permissionDecisionReason.length > 0, 'bad deny JSON');
      console.log(`ok   DENY  : ${cmd}`);
    } else {
      assert.ok(rc === 0 && out.length === 0, `expected silent allow`);
      console.log(`ok   ALLOW : ${cmd}`);
    }
  } catch (e) {
    console.log(`FAIL want ${expect}: ${cmd} (rc=${rc} out=${out}) — ${e.message}`);
    fails++;
  }
}

// 1. feat(foo), no test(foo) yet → DENY (the core catch).
run('deny', 'git commit -m "feat(foo): x"');
// 5. test(foo) itself (type != feat) → ALLOW.
run('allow', 'git commit -m "test(foo): x"');
// 3. feat(bar) standard task → ALLOW.
run('allow', 'git commit -m "feat(bar): x"');
// 4. feat(baz) in no PLAN → ALLOW.
run('allow', 'git commit -m "feat(baz): x"');
// 8. anchored regex: feat(foo): only in the body of a fix(y) subject → ALLOW.
run('allow', 'git commit -m "fix(y): mention feat(foo): in body"');
// 7. unparseable subject → ALLOW.
run('allow', 'git commit');
run('allow', 'git commit -F msg.txt');
// 6. non-commit command → ALLOW via fast path, without reading the fixture.
chmodSync(canary, 0o000); // any fixture read would error the gate → surface it (best-effort on Windows)
run('allow', 'ls foo');
chmodSync(canary, 0o644);

// 2. after a test(foo) commit exists → ALLOW (RED was done).
git(work, 'commit', '-q', '--allow-empty', '-m', 'test(foo): red');
run('allow', 'git commit -m "feat(foo): x"');

// 9. same scope=foo as BOTH tdd and standard across two PLANs → ALLOW (ambiguous). Fresh repo with no
//    test(foo) so only ambiguity (not the RED check) can produce the allow.
const amb = makeRepo();
mkdirSync(join(amb, 'specs', 'a'), { recursive: true });
mkdirSync(join(amb, 'specs', 'b'), { recursive: true });
writeFileSync(join(amb, 'specs', 'a', 'PLAN.md'), '- **T1** [tdd] scope=`foo` deps=[] covers=[AC-1]: x\n');
writeFileSync(join(amb, 'specs', 'b', 'PLAN.md'), '- **T2** [standard] scope=`foo` deps=[] covers=[AC-2]: y\n');
run('allow', 'git commit -m "feat(foo): x"', amb);

// 10. divergence guard: feat(foo) as the FIRST-EVER commit → empty `git log` → DENY. A wrong blanket
//     try/catch port (allow-on-git-error) would pass fixtures 1-9 but silently break the core catch here.
const fresh = mkdtempSync(join(tmpdir(), 'tddgate-'));
execFileSync('git', ['init', '-q'], { cwd: fresh });
mkdirSync(join(fresh, 'specs', 'fix'), { recursive: true });
writeFileSync(join(fresh, 'specs', 'fix', 'PLAN.md'),
  '- **T1** [tdd] scope=`foo` deps=[] covers=[AC-1]: behavior\n');
run('deny', 'git commit -m "feat(foo): x"', fresh);

rmSync(work, { recursive: true, force: true });
rmSync(amb, { recursive: true, force: true });
rmSync(fresh, { recursive: true, force: true });

// 11-13. baseRef bound: `.devloop/state/<slug>.base` scopes the RED scan to `<base>..HEAD`.
const based = makeRepo();
mkdirSync(join(based, 'specs', 'fix'), { recursive: true });
writeFileSync(join(based, 'specs', 'fix', 'PLAN.md'), '- **T1** [tdd] scope=`foo` deps=[] covers=[AC-1]: behavior\n');
git(based, 'commit', '-q', '--allow-empty', '-m', 'test(foo): red'); // pre-base test
const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: based, encoding: 'utf8' }).trim();
mkdirSync(join(based, '.devloop', 'state'), { recursive: true });
writeFileSync(join(based, '.devloop', 'state', 'fix.base'), baseSha + '\n');

// 11. pre-base test(foo) is OUTSIDE `<base>..HEAD` -> RED check finds nothing in range -> DENY
//     (an unbounded scan would have ALLOWed on this same test — the false-pass baseRef bounding closes).
run('deny', 'git commit -m "feat(foo): x"', based);

// 12. a NEW test(foo) commit AFTER the base -> inside the range -> ALLOW.
git(based, 'commit', '-q', '--allow-empty', '-m', 'test(foo): red again, after base');
run('allow', 'git commit -m "feat(foo): x"', based);

// 13. `.base` pointing at a well-formed but non-existent commit sha -> falls back to the unbounded
//     scan (fail-open) -> the pre-base test(foo) satisfies RED exactly as it would without baseRef bounding.
const invalidBase = makeRepo();
mkdirSync(join(invalidBase, 'specs', 'fix'), { recursive: true });
writeFileSync(join(invalidBase, 'specs', 'fix', 'PLAN.md'), '- **T1** [tdd] scope=`foo` deps=[] covers=[AC-1]: behavior\n');
git(invalidBase, 'commit', '-q', '--allow-empty', '-m', 'test(foo): red');
mkdirSync(join(invalidBase, '.devloop', 'state'), { recursive: true });
writeFileSync(join(invalidBase, '.devloop', 'state', 'fix.base'), `${'f'.repeat(40)}\n`);
run('allow', 'git commit -m "feat(foo): x"', invalidBase);

rmSync(based, { recursive: true, force: true });
rmSync(invalidBase, { recursive: true, force: true });

// 14-15. commit-if-staged.mjs commit channel. A build that
// widens nothing in tdd-gate would pass every leg above while every helper-mediated commit bypasses
// TDD enforcement — these two legs are the ONLY ones that catch that. The helper carries `-m
// "<subject>"` in its own argv (commit-if-staged.mjs:14), so the existing subject parse is reused
// unmodified; no test duplicates it.
const helper = makeRepo();
mkdirSync(join(helper, 'specs', 'fix'), { recursive: true });
writeFileSync(join(helper, 'specs', 'fix', 'PLAN.md'),
  '- **T1** [tdd] scope=`foo` deps=[] covers=[AC-1]: behavior\n');
// 14. helper-carried feat(foo) commit, no preceding test(foo) → DENY.
run('deny', 'node scripts/commit-if-staged.mjs --path src/x.js -m "feat(foo): impl"', helper);
// 15. same helper-carried commit, RED commit present → ALLOW (mirror of leg 14).
git(helper, 'commit', '-q', '--allow-empty', '-m', 'test(foo): red');
run('allow', 'node scripts/commit-if-staged.mjs --path src/x.js -m "feat(foo): impl"', helper);
rmSync(helper, { recursive: true, force: true });

// ============================================================================================
// Worktree mode (the feature-root seat model). Three evidence-seat sources —
// `.devloop/state/active`'s FR, commit-if-staged's `--root`, and the registered-worktree fallback
// sweep — each proven where the in-tree sweep alone could never find the scope (no specs/ of its
// own at the main root), plus the same-slug dedupe and the ambiguous-DENY rows. Every fixture here
// is a dedicated repo via makeRepo()/addWorktree(); the identity legs above (1-15) are untouched
// and register no worktree anywhere, which is the in-tree byte-identical proof.
// ============================================================================================
function addWorktree(dir, slug) {
  execFileSync('git', ['worktree', 'add', '-b', slug, join('.devloop', 'worktrees', slug), 'HEAD'], { cwd: dir, stdio: 'ignore' });
  return join(dir, '.devloop', 'worktrees', slug);
}
function writePlanAt(root, slug, body) {
  mkdirSync(join(root, 'specs', slug), { recursive: true });
  writeFileSync(join(root, 'specs', slug, 'PLAN.md'), body);
}
function setActive(dir, slug) {
  mkdirSync(join(dir, '.devloop', 'state'), { recursive: true });
  writeFileSync(join(dir, '.devloop', 'state', 'active'), `${slug}\n`);
}

// --- 16-17. active-pointer channel: `.devloop/state/active` seats the sweep + RED-check at the
//     pointer slug's own registered FR. `.devloop/state/active` is main-root machine state (D1),
//     so the GATE PROCESS ITSELF is spawned at `pw` (the main root) — not `wtDir` — mirroring how
//     the real hook always runs at the project root regardless of the tool call's own execution
//     context; a gate spawned AT wtDir would resolve everything via its own bare process.cwd()
//     regardless of whether the FR-seat threading exists at all, silently passing for the wrong
//     reason. The main root has no specs/ of its own for this slug at all, so a build that
//     swept/checked at cwd would find nothing and wrongly ALLOW leg 16.
{
  const pw = makeRepo();
  const wtDir = addWorktree(pw, 'foo');
  writePlanAt(wtDir, 'foo', '- **T1** [tdd] scope=`foo` deps=[] covers=[AC-1]: behavior\n');
  setActive(pw, 'foo');
  // 16. no test(foo) commit anywhere in the FR's own history -> DENY.
  run('deny', 'git commit -m "feat(foo): x"', pw);
  // 17. a test(foo) commit lands IN THE FR -> RED confirmed -> ALLOW.
  git(wtDir, 'commit', '-q', '--allow-empty', '-m', 'test(foo): red');
  run('allow', 'git commit -m "feat(foo): x"', pw);
  rmSync(pw, { recursive: true, force: true });
}

// --- 18-19. --root channel: the main session's own shell never `cd`s (D3.3) — it names the FR
//     explicitly on the commit-if-staged.mjs helper call, evaluated from the MAIN root's cwd, no
//     active pointer set at all. Both legs also prove --root's order-independence (batch-1 claim).
{
  const rw = makeRepo();
  const wtDir = addWorktree(rw, 'bar');
  writePlanAt(wtDir, 'bar', '- **T1** [tdd] scope=`bar` deps=[] covers=[AC-1]: behavior\n');
  // 18. no test(bar) in the FR -> DENY, --root given AFTER --path/-m.
  run('deny', `node scripts/commit-if-staged.mjs --path src/x.js -m "feat(bar): impl" --root ${wtDir}`, rw);
  // 19. RED lands in the FR -> ALLOW, --root given BEFORE --path/-m this time.
  git(wtDir, 'commit', '-q', '--allow-empty', '-m', 'test(bar): red');
  run('allow', `node scripts/commit-if-staged.mjs --root ${wtDir} --path src/x.js -m "feat(bar): impl"`, rw);
  rmSync(rw, { recursive: true, force: true });
}

// --- 20-21. fallback sweep: NO active pointer, the scope belongs to a registered worktree the
//     main root has never heard of (no specs/ of its own for this slug) -> the fallback's
//     registered-worktree enumeration is the ONLY way to find it.
{
  const fw = makeRepo();
  const wtDir = addWorktree(fw, 'baz');
  writePlanAt(wtDir, 'baz', '- **T1** [tdd] scope=`baz` deps=[] covers=[AC-1]: behavior\n');
  // 20. no test(baz) anywhere -> DENY, evaluated from the MAIN root (no active pointer, no --root).
  run('deny', 'git commit -m "feat(baz): x"', fw);
  // 21. RED lands in the FR -> ALLOW.
  git(wtDir, 'commit', '-q', '--allow-empty', '-m', 'test(baz): red');
  run('allow', 'git commit -m "feat(baz): x"', fw);
  rmSync(fw, { recursive: true, force: true });
}

// --- 22. same-slug dedupe: a keep-mode revision cycle has the SAME PLAN (same slug, same scope)
//     on the default branch (main root) AND in the FR. Without dedupe hits.length===2 -> fails
//     open (ALLOWs with no RED anywhere, tdd-gate.mjs's own documented gap); the dedupe keeps only
//     the FR copy -> hits.length===1 -> the missing RED is correctly caught (DENY).
{
  const dw = makeRepo();
  writePlanAt(dw, 'qux', '- **T1** [tdd] scope=`qux` deps=[] covers=[AC-1]: behavior\n'); // main-root copy
  const wtDir = addWorktree(dw, 'qux');
  writePlanAt(wtDir, 'qux', '- **T1** [tdd] scope=`qux` deps=[] covers=[AC-1]: behavior\n'); // FR copy, identical
  run('deny', 'git commit -m "feat(qux): x"', dw); // no test(qux) anywhere -> DENY, not fail-open
  rmSync(dw, { recursive: true, force: true });
}

// --- 23. zero-hits-at-the-pointer-seat: a LIVE pointer names a DIFFERENT slug (its own FR has no
//     PLAN for THIS scope at all) while the actual commit's scope belongs to a separate, in-tree
//     (no worktree) feature -> the pointer-seated sweep alone finds nothing; the fallback must
//     still catch the in-tree feature's own violation (R3 fold: a stale pointer must not swallow a
//     different feature's in-tree commit).
{
  const zw = makeRepo();
  const otherWt = addWorktree(zw, 'other');
  writePlanAt(otherWt, 'other', '- **T1** [tdd] scope=`other` deps=[] covers=[AC-1]: behavior\n');
  setActive(zw, 'other'); // points at a DIFFERENT slug than the one committing below
  writePlanAt(zw, 'inplace', '- **T1** [tdd] scope=`inplace` deps=[] covers=[AC-1]: behavior\n'); // in-tree, no worktree
  run('deny', 'git commit -m "feat(inplace): x"', zw);
  git(zw, 'commit', '-q', '--allow-empty', '-m', 'test(inplace): red');
  run('allow', 'git commit -m "feat(inplace): x"', zw);
  rmSync(zw, { recursive: true, force: true });
}

// --- 24-27. ambiguous FR (an unregistered-dir state) -> DENY, fail-closed, regardless of
//     how the scope was found (a stale un-migrated main-root PLAN copy, or a pointer naming the
//     ambiguous slug directly) — and must NOT leak into an unrelated scope's own commit.
{
  // 24-25. found via the fallback's stale main-root copy; ambiguous outranks even a present RED.
  const aw = makeRepo();
  writePlanAt(aw, 'amb', '- **T1** [tdd] scope=`amb` deps=[] covers=[AC-1]: behavior\n');
  mkdirSync(join(aw, '.devloop', 'worktrees', 'amb'), { recursive: true }); // never `git worktree add`-ed
  run('deny', 'git commit -m "feat(amb): x"', aw);
  git(aw, 'commit', '-q', '--allow-empty', '-m', 'test(amb): red');
  run('deny', 'git commit -m "feat(amb): x"', aw); // RED present -> still DENY (ambiguous outranks RED)
  rmSync(aw, { recursive: true, force: true });

  // 26. the active pointer names the ambiguous slug directly (source 1's own fallthrough to the
  //     fallback, D1's "never guess") -> same DENY.
  const aw2 = makeRepo();
  writePlanAt(aw2, 'amb2', '- **T1** [tdd] scope=`amb2` deps=[] covers=[AC-1]: behavior\n');
  mkdirSync(join(aw2, '.devloop', 'worktrees', 'amb2'), { recursive: true });
  setActive(aw2, 'amb2');
  run('deny', 'git commit -m "feat(amb2): x"', aw2);
  rmSync(aw2, { recursive: true, force: true });

  // 27. over-blocking guard: an ambiguous dir for a DIFFERENT slug must not affect an unrelated
  //     feature's own (non-matching) commit.
  const uw = makeRepo();
  mkdirSync(join(uw, '.devloop', 'worktrees', 'unrelated-amb'), { recursive: true });
  run('allow', 'git commit -m "feat(nomatch): x"', uw); // no PLAN anywhere matches -> allow, unaffected
  rmSync(uw, { recursive: true, force: true });
}

// --- 28-29. --root takes priority over an active pointer naming a DIFFERENT slug (D3.3's "trust
//     the value literally" — the main session's own explicit seat outranks a stale/unrelated
//     pointer for THIS specific commit call).
{
  const pr = makeRepo();
  const otherWt = addWorktree(pr, 'other2');
  writePlanAt(otherWt, 'other2', '- **T1** [tdd] scope=`other2` deps=[] covers=[AC-1]: behavior\n');
  setActive(pr, 'other2');
  const rootWt = addWorktree(pr, 'rooted');
  writePlanAt(rootWt, 'rooted', '- **T1** [tdd] scope=`rooted` deps=[] covers=[AC-1]: behavior\n');
  run('deny', `node scripts/commit-if-staged.mjs --root ${rootWt} --path x -m "feat(rooted): impl"`, pr);
  git(rootWt, 'commit', '-q', '--allow-empty', '-m', 'test(rooted): red');
  run('allow', `node scripts/commit-if-staged.mjs --root ${rootWt} --path x -m "feat(rooted): impl"`, pr);
  rmSync(pr, { recursive: true, force: true });
}

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
