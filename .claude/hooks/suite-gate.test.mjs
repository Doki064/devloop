#!/usr/bin/env node
// Suite for the dev-tooling suite-gate hook's decision logic (commit detection + gated-path
// classification). The suite-run/deny half is exercised live by the hook's first real firing —
// its inputs (spawnSync over the real suites) have exactly one behavior worth pinning here: which
// commands and which staged paths open the gate at all.
import assert from 'node:assert';
import { commitTarget, GATED_RE } from './suite-gate.mjs';

let n = 0;
function check(label, fn) {
  n += 1;
  try { fn(); } catch (e) {
    console.error(`FAIL ${label}: ${e.message}`);
    process.exit(1);
  }
}

// -- commitTarget: what counts as a commit aimed at this repo --
check('plain commit', () => {
  const t = commitTarget('git commit -m "feat(x): y"');
  assert.ok(t && t.dashC === null && t.all === false);
});
check('rtk-rewritten commit', () => assert.ok(commitTarget('rtk git commit -m x')));
check('chained commit after add', () => assert.ok(commitTarget('git add -A && git commit -m x')));
check('-C path extracted', () =>
  assert.equal(commitTarget('git -C /tmp/fixture commit -m x').dashC, '/tmp/fixture'));
check('-C quoted path unquoted', () =>
  assert.equal(commitTarget('git -C "/tmp/my fixture" commit -m x').dashC, '/tmp/my fixture'));
check('-am sets all', () => assert.equal(commitTarget('git commit -am "x"').all, true));
check('--all sets all', () => assert.equal(commitTarget('git commit --all -m x').all, true));
check('plain -m is not all', () => assert.equal(commitTarget('git commit -m x').all, false));
check('non-commit git', () => assert.equal(commitTarget('git status'), null));
check('commit word without git', () => assert.equal(commitTarget('echo commit'), null));
check('pipe bounds the match', () =>
  assert.equal(commitTarget('git log --oneline | grep commit'), null));
check('separator bounds the match', () =>
  assert.equal(commitTarget('git status; echo commit'), null));
check('node helper is not a git commit', () =>
  assert.equal(commitTarget('node scripts/commit-if-staged.mjs -m "feat(x): y"'), null));

// -- commitTarget.wide: shapes that stage paths at commit time, invisible to a pre-run --cached
// inspection (one-call `git add … && git commit`, and pathspec-form `git commit <paths> -m …`) --
check('git add then chained commit sets wide', () =>
  assert.equal(commitTarget('git add scripts/foo.mjs && git commit -m x').wide, true));
check('git add via semicolon still sets wide', () =>
  assert.equal(commitTarget('git add -A; git commit -m x').wide, true));
check('plain commit with no add/pathspec is not wide', () =>
  assert.equal(commitTarget('git commit -m x').wide, false));
check('pathspec-form commit sets wide', () =>
  assert.equal(commitTarget('git commit scripts/foo.mjs hooks/bar.mjs -m "x"').wide, true));
check('pathspec after the message also sets wide', () =>
  assert.equal(commitTarget('git commit -m "x" scripts/foo.mjs').wide, true));
check('a quoted message mentioning a path is not mistaken for a pathspec', () =>
  assert.equal(commitTarget('git commit -m "fixed scripts/foo.mjs"').wide, false));
check('-am combined flag consumes its message, not wide', () =>
  assert.equal(commitTarget('git commit -am "msg"').wide, false));
check('--amend with -m is not wide', () =>
  assert.equal(commitTarget('git commit --amend -m x').wide, false));

// -- GATED_RE: which staged paths demand a green suite --
for (const p of ['scripts/atomic-write.mjs', 'hooks/scripts/stage-guard.mjs', 'hooks/hooks.json']) {
  check(`gated: ${p}`, () => assert.ok(GATED_RE.test(p)));
}
for (const p of ['docs/USAGE.md', '.claude/hooks/suite-gate.mjs', 'skills/plan/SKILL.md', 'scriptsx/y.mjs']) {
  check(`not gated: ${p}`, () => assert.ok(!GATED_RE.test(p)));
}

console.log(`suite-gate: ${n} checks passed`);
