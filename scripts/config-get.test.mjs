#!/usr/bin/env node
// Dogfood for config-get.mjs — assert-based, no framework. Every case runs in its own
// os.tmpdir() cwd so it NEVER touches the real repo's .devloop/CONFIG.md.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'config-get.mjs');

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

function work() {
  return fs.mkdtempSync(join(tmpdir(), 'configget-'));
}

function writeConfig(cwd, content) {
  const p = join(cwd, '.devloop', 'CONFIG.md');
  fs.mkdirSync(dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

function run(cwd, args) {
  return spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8' });
}

const SEVEN_ALL_INHERIT = [
  '## Models',
  '',
  '| agent | model |',
  '|-------|-------|',
  '| researcher | inherit |',
  '| planner | inherit |',
  '| implementer | inherit |',
  '| verifier | inherit |',
  '| doctor | inherit |',
  '| reviewer | inherit |',
  '| learner | inherit |',
  '',
].join('\n');

check('configured value: prints the override, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, SEVEN_ALL_INHERIT.replace('| planner | inherit |', '| planner | opus |'));
  const r = run(cwd, ['planner']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), 'opus');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('inherit row: prints nothing, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, SEVEN_ALL_INHERIT);
  const r = run(cwd, ['researcher']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('unknown agent: prints nothing, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, SEVEN_ALL_INHERIT);
  const r = run(cwd, ['no-such-agent']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('missing ## Models section: prints nothing, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, '# Config\n\nNo models section here.\n');
  const r = run(cwd, ['planner']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('missing file: prints nothing, exit 0', () => {
  const cwd = work();
  const r = run(cwd, ['planner']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('malformed table (no pipe rows in section): prints nothing, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, '## Models\n\nplanner: opus (not a table)\n\n## Next\n');
  const r = run(cwd, ['planner']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('malformed row (wrong cell count) does not crash and is skipped, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, [
    '## Models',
    '| agent | model | extra |',
    '|---|---|---|',
    '| planner | opus | bogus |',
    '',
  ].join('\n'));
  const r = run(cwd, ['planner']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, ''); // 3-cell row never matches — skipped, not a crash
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('empty cell: prints nothing, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, [
    '## Models',
    '| agent | model |',
    '|---|---|',
    '| planner |  |',
    '',
  ].join('\n'));
  const r = run(cwd, ['planner']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('missing argument: prints nothing, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, SEVEN_ALL_INHERIT);
  const r = run(cwd, []);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('a configured row among inherit rows returns ONLY that row (not neighbors)', () => {
  const cwd = work();
  writeConfig(cwd, SEVEN_ALL_INHERIT.replace('| verifier | inherit |', '| verifier | claude-opus-4-6 |'));
  const rVerifier = run(cwd, ['verifier']);
  const rPlanner = run(cwd, ['planner']);
  const rDoctor = run(cwd, ['doctor']);
  assert.strictEqual(rVerifier.status, 0, rVerifier.stderr);
  assert.strictEqual(rVerifier.stdout.trim(), 'claude-opus-4-6');
  assert.strictEqual(rPlanner.status, 0, rPlanner.stderr);
  assert.strictEqual(rPlanner.stdout, '');
  assert.strictEqual(rDoctor.status, 0, rDoctor.stderr);
  assert.strictEqual(rDoctor.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

// -- --behavior mode -----------------------------------------------------------------------

const BEHAVIOR_SECTION = [
  '## Behavior',
  '',
  '| setting | value |',
  '|---------|-------|',
  '| heal | off |',
  '| heal-replan | on |',
  '| spikes | off |',
  '| claude-md-line-budget | 300 |',
  '| claude-md-import-budget | 8 |',
  '',
].join('\n');

check('--behavior mode: configured value printed raw, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, BEHAVIOR_SECTION);
  const r = run(cwd, ['--behavior', 'heal']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), 'off');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('--behavior mode: integer setting printed raw (no interpretation)', () => {
  const cwd = work();
  writeConfig(cwd, BEHAVIOR_SECTION);
  const r = run(cwd, ['--behavior', 'claude-md-line-budget']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), '300');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('--behavior mode: absent ## Behavior section prints nothing, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, SEVEN_ALL_INHERIT); // Models section only
  const r = run(cwd, ['--behavior', 'heal']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('--behavior mode: unknown setting prints nothing, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, BEHAVIOR_SECTION);
  const r = run(cwd, ['--behavior', 'no-such-setting']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('--behavior mode: missing setting argument prints nothing, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, BEHAVIOR_SECTION);
  const r = run(cwd, ['--behavior']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('--behavior mode: malformed row (wrong cell count) skipped, not a crash', () => {
  const cwd = work();
  writeConfig(cwd, [
    '## Behavior',
    '| setting | value | extra |',
    '|---|---|---|',
    '| heal | off | bogus |',
    '',
  ].join('\n'));
  const r = run(cwd, ['--behavior', 'heal']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, ''); // 3-cell row never matches — skipped
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('Models mode still works with both sections present', () => {
  const cwd = work();
  writeConfig(cwd, SEVEN_ALL_INHERIT.replace('| planner | inherit |', '| planner | opus |') + '\n' + BEHAVIOR_SECTION);
  const r = run(cwd, ['planner']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), 'opus');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('--behavior mode still works with both sections present', () => {
  const cwd = work();
  writeConfig(cwd, SEVEN_ALL_INHERIT.replace('| planner | inherit |', '| planner | opus |') + '\n' + BEHAVIOR_SECTION);
  const r = run(cwd, ['--behavior', 'heal-replan']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), 'on');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('section isolation: a Behavior-section key never satisfies a Models query', () => {
  const cwd = work();
  // "heal" lives only in ## Behavior — querying it as an agent name (Models mode) must miss.
  writeConfig(cwd, SEVEN_ALL_INHERIT + '\n' + BEHAVIOR_SECTION);
  const r = run(cwd, ['heal']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('section isolation: a Models-section agent never satisfies a --behavior query', () => {
  const cwd = work();
  // "planner" lives only in ## Models — querying it as a setting name (--behavior mode) must miss.
  writeConfig(cwd, SEVEN_ALL_INHERIT.replace('| planner | inherit |', '| planner | opus |') + '\n' + BEHAVIOR_SECTION);
  const r = run(cwd, ['--behavior', 'planner']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('both --behavior and an agent positional given: fail open, no output, exit 0', () => {
  const cwd = work();
  writeConfig(cwd, SEVEN_ALL_INHERIT.replace('| planner | inherit |', '| planner | opus |') + '\n' + BEHAVIOR_SECTION);
  const r = run(cwd, ['planner', '--behavior', 'heal']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  fs.rmSync(cwd, { recursive: true, force: true });
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
