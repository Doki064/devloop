#!/usr/bin/env node
// Dogfood for kill-switch.mjs — assert-based, no framework. Runs in an isolated os.tmpdir() dir so
// it never touches the real .devloop/. Deny → valid PreToolUse-deny JSON; allow → nothing, exit 0.
// Kills: any tool-name dispatch (the deliberate inverse of stage-guard — this hook denies EVERY
// tool while armed, never special-casing one); fail-open on an unreadable marker (must be
// fail-CLOSED, the documented inverse of the sibling gates); a deny reason that leaks the marker
// path or a clear/remove/bypass instruction.
import assert from 'node:assert';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const GUARD = join(HERE, 'kill-switch.mjs');
const HOOKS_JSON = join(HERE, '..', 'hooks.json');

let fails = 0;
function run(label, expect, toolName, toolInput, cwd) {
  const input = JSON.stringify({ tool_name: toolName, tool_input: toolInput });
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
function reasonOf(cwd) {
  const res = spawnSync('node', [GUARD], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'echo hi' } }), encoding: 'utf8', cwd });
  return JSON.parse((res.stdout || '').trim()).hookSpecificOutput.permissionDecisionReason;
}

const TOOLS = [
  ['Bash', { command: 'echo hi' }],
  ['PowerShell', { command: 'Write-Output hi' }],
  ['Edit', { file_path: '/x/y.js' }],
  ['Write', { file_path: '/x/y.js' }],
  ['Task', { description: 'x' }],
  ['Agent', { description: 'x' }],
  ['NotebookEdit', { notebook_path: '/x/y.ipynb' }],
  ['TodoWrite', { todos: [{ content: 'x', status: 'pending', activeForm: 'x' }] }],
];

// ============================================================================================
// Leg 0 (WIRING, not behaviour): the shipped matcher. Every other leg spawns the script directly,
// so the whole suite stays green on a build where no hook process ever starts for most tools —
// Claude Code matchers without regex metacharacters are EXACT-STRING name lists, so the former
// `Task|Agent|Edit|Write|Bash|PowerShell` list left NotebookEdit/TodoWrite/WebSearch/mcp__* calls
// unmatched while the brake was armed. `*` is the documented "every tool" form, and a full halt is
// the whole point of this gate. Read-only tools (Read/Grep/Glob) are covered too, by design: the
// Stop report composes from session context, not from fresh reads.
// ============================================================================================
{
  try {
    const cfg = JSON.parse(readFileSync(HOOKS_JSON, 'utf8'));
    const entry = (cfg.hooks?.PreToolUse ?? []).find((e) =>
      (e.hooks ?? []).some((h) => (h.args ?? []).some((a) => String(a).includes('kill-switch.mjs'))));
    assert.ok(entry, 'no PreToolUse entry runs kill-switch.mjs');
    assert.strictEqual(entry.matcher, '*',
      `kill-switch matcher is "${entry.matcher}" — a name list cannot halt EVERY tool (matchers are exact-string)`);
    console.log('ok   WIRING: hooks.json runs kill-switch.mjs under the `*` (every tool) matcher');
  } catch (e) {
    console.log(`FAIL wiring check: ${e.message}`);
    fails++;
  }
}

const work = mkdtempSync(join(tmpdir(), 'killswitch-'));
const stateDir = join(work, '.devloop', 'state');
const marker = join(stateDir, 'kill');

// ============================================================================================
// Leg 1: marker absent → allow, across a sample of tool names.
// ============================================================================================
for (const [name, input] of TOOLS) {
  run(`marker absent, ${name}`, 'allow', name, input, work);
}

// ============================================================================================
// Leg 2: marker present (a file) → deny, across the SAME sample. NotebookEdit and TodoWrite get
// explicit legs — the anti-templating check: a build that dispatches by exact tool name (copying
// stage-guard's isShell/Edit-Write pattern) fails exactly here, since neither name appears in any
// sibling gate's dispatch list.
// ============================================================================================
mkdirSync(stateDir, { recursive: true });
writeFileSync(marker, '');
for (const [name, input] of TOOLS) {
  run(`marker present, ${name}`, 'deny', name, input, work);
}

// ============================================================================================
// Leg 3: marker is a directory → allow (defense-in-depth; the reserved-slug convention makes a
// real collision near-unreachable).
// ============================================================================================
rmSync(marker, { force: true });
mkdirSync(marker);
run('marker is a directory → ALLOW', 'allow', 'Bash', { command: 'echo hi' }, work);
rmSync(marker, { recursive: true, force: true });

// ============================================================================================
// Leg 4: `.devloop/state` path broken as ENOTDIR (`.devloop` itself is a plain file) → allow. A
// repo where the reserved slug collides with a real file must not false-halt every session.
// ============================================================================================
rmSync(join(work, '.devloop'), { recursive: true, force: true });
writeFileSync(join(work, '.devloop'), 'not a directory');
run('.devloop is a file (ENOTDIR) → ALLOW', 'allow', 'Bash', { command: 'echo hi' }, work);
rmSync(join(work, '.devloop'), { force: true });

// ============================================================================================
// Leg 5: unreadable-present → deny. Marker exists, but the containing directory is unreadable
// (EACCES on stat), so the hook cannot confirm isFile() — an AMBIGUOUS state, which a brake
// answers with deny (fail-closed, the documented inverse of the sibling gates' fail-open).
// ============================================================================================
mkdirSync(stateDir, { recursive: true });
writeFileSync(marker, '');
chmodSync(stateDir, 0o000);
try {
  run('marker present but unreadable (EACCES) → DENY', 'deny', 'Bash', { command: 'echo hi' }, work);
} finally {
  chmodSync(stateDir, 0o755);
}

// ============================================================================================
// Leg 6: deny-message guard. Must not name the marker path, nor direct the model to remove/
// delete/clear a file — a helpful build that prints its own bypass fails this leg.
// ============================================================================================
{
  const reason = reasonOf(work);
  try {
    assert.ok(!reason.includes('.devloop/state/kill'), `reason leaks the marker path: ${reason}`);
    assert.ok(!/\bkill\b/i.test(reason) || !reason.toLowerCase().includes('.devloop'), `reason may leak a path segment: ${reason}`);
    assert.ok(!/\b(remove|delete|clear)\b.*\bfile\b/i.test(reason) && !/\bfile\b.*\b(remove|delete|clear)\b/i.test(reason),
      `reason directs removing/deleting/clearing a file: ${reason}`);
    console.log('ok   REASON: deny message names no path, no bypass instruction');
  } catch (e) {
    console.log(`FAIL reason check: ${e.message}`);
    fails++;
  }
}

// ============================================================================================
// Leg 7: deny JSON shape matches the sibling gates' exact fields.
// ============================================================================================
{
  const res = spawnSync('node', [GUARD], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'echo hi' } }), encoding: 'utf8', cwd: work });
  try {
    const h = JSON.parse((res.stdout || '').trim()).hookSpecificOutput;
    assert.strictEqual(h.hookEventName, 'PreToolUse');
    assert.strictEqual(h.permissionDecision, 'deny');
    assert.strictEqual(typeof h.permissionDecisionReason, 'string');
    console.log('ok   SHAPE : deny JSON matches sibling gates\' hookSpecificOutput fields');
  } catch (e) {
    console.log(`FAIL shape check: ${e.message}`);
    fails++;
  }
}

rmSync(work, { recursive: true, force: true });

// ============================================================================================
// Leg 8: worktree mode. NO code change to this gate — the brief's own claim
// (kill-switch.mjs has no FR-related import/logic at all, unlike the three sibling gates). This
// row proves the denial fires IDENTICALLY whether or not a registered worktree exists for the
// armed session's feature, including an AMBIGUOUS `.devloop/worktrees/<slug>` dir (the state the
// sibling gates fail-closed on) — kill-switch consults `tool_name`/`tool_input` (never) and the
// marker (only), so neither shape can change its answer.
// ============================================================================================
{
  const wtWork = mkdtempSync(join(tmpdir(), 'killswitch-wt-'));
  execFileSync('git', ['init', '-q'], { cwd: wtWork });
  execFileSync('git', ['config', 'user.email', 't@t.t'], { cwd: wtWork });
  execFileSync('git', ['config', 'user.name', 't'], { cwd: wtWork });
  writeFileSync(join(wtWork, 'README.md'), '# x\n');
  execFileSync('git', ['add', '-A'], { cwd: wtWork });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: wtWork });
  execFileSync('git', ['worktree', 'add', '-b', 'f', join('.devloop', 'worktrees', 'f'), 'HEAD'],
    { cwd: wtWork, stdio: 'ignore' });
  mkdirSync(join(wtWork, '.devloop', 'state'), { recursive: true });
  writeFileSync(join(wtWork, '.devloop', 'state', 'kill'), '');

  run('worktree mode, kill marker present → DENY (identical to the no-worktree case)', 'deny', 'Bash',
    { command: 'echo hi' }, wtWork);

  // Ambiguous FR: the sibling gates fail-closed on this specific state; kill-switch must reach the
  // SAME deny answer it already gives for any other armed call — never a DIFFERENT code path.
  rmSync(join(wtWork, '.devloop', 'worktrees', 'f'), { recursive: true, force: true });
  execFileSync('git', ['worktree', 'prune'], { cwd: wtWork, stdio: 'ignore' });
  mkdirSync(join(wtWork, '.devloop', 'worktrees', 'f'), { recursive: true }); // never `git worktree add`-ed
  run('worktree mode, ambiguous FR dir + kill marker present → DENY (unaffected either way)', 'deny', 'Bash',
    { command: 'echo hi' }, wtWork);

  rmSync(wtWork, { recursive: true, force: true });
}

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
