#!/usr/bin/env node
// devloop branch-start — drive's own off/degrade-path branch mover (skills/drive/SKILL.md's
// worktree-toggle-off branch step): reuse an existing `<slug>` branch if one exists, else create it
// from HEAD and record the branch point first.
//
// `.base` is written ONLY on the create path, never on reuse — recording it on reuse would
// silently re-bound every ranged TDD/heal/doctor scan (tdd-gate.mjs, heal-guard.mjs, doctor-scan.mjs)
// mid-feature, on a plain resume that never should have moved the branch point.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { atomicWrite } from './atomic-write.mjs';

function main() {
  const [branch] = process.argv.slice(2);
  if (!branch) {
    console.error('usage: branch-start.mjs <branch>');
    process.exit(1);
  }

  try {
    execFileSync('git', ['switch', branch], { stdio: 'ignore' });
    process.exit(0); // reuse path: branch already exists -> no .base write
  } catch {
    // fall through to the create path
  }

  try {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }); // includes trailing \n, matches `>` redirect
    atomicWrite(`.devloop/state/${branch}.base`, sha); // export call — CLI scoping doesn't apply here
    execFileSync('git', ['switch', '-c', branch], { stdio: 'ignore' });
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  process.exit(0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
