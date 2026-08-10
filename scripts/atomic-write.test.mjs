#!/usr/bin/env node
// Dogfood for atomic-write.mjs — assert-based, no framework. Runs in an isolated os.tmpdir() dir so it
// NEVER touches the real repo. The fsync-call-count test is THE guard against a build that drops fsync —
// do not skip it. Legs 1-5 drive the export directly (untouched by the CLI content-source work); the CLI legs
// below drive the process via spawnSync and own their own expected literals, never importing anything
// from atomic-write.mjs beyond the export under test.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWrite } from './atomic-write.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'atomic-write.mjs');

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

const work = fs.mkdtempSync(join(tmpdir(), 'atomicwrite-'));

// 1. fsync is invoked (primary guard) — file fd + dir fd attempt → at least 2 calls.
check('fsyncSync invoked at least twice', () => {
  const target = join(work, 'fsync.txt');
  const original = fs.fsyncSync;
  let calls = 0;
  fs.fsyncSync = (...args) => { calls++; return original.apply(fs, args); };
  try {
    atomicWrite(target, 'x');
  } finally {
    fs.fsyncSync = original;
  }
  assert.ok(calls >= 2, `expected >=2 fsyncSync calls, got ${calls}`);
});

// 2. --once preserves first content.
check('once preserves first content', () => {
  const target = join(work, 'once.txt');
  atomicWrite(target, 'AAA');
  atomicWrite(target, 'BBB', { once: true });
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'AAA');
});

// 3. byte-exact, no trailing newline.
check('byte-exact write, no trailing newline', () => {
  const target = join(work, 'exact.txt');
  atomicWrite(target, 'my-slug');
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'my-slug');
});

// 4. non-once overwrites.
check('non-once overwrites', () => {
  const target = join(work, 'overwrite.txt');
  atomicWrite(target, 'AAA');
  atomicWrite(target, 'BBB');
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'BBB');
});

// 5. no .tmp leftover.
check('no .tmp leftover', () => {
  const target = join(work, 'clean.txt');
  atomicWrite(target, 'content');
  const leftovers = fs.readdirSync(work).filter((f) => f.endsWith('.tmp'));
  assert.deepStrictEqual(leftovers, []);
});

fs.rmSync(work, { recursive: true, force: true });

// ---- CLI content sources + explicit target resolution + path scoping ----
// Every CLI leg runs in its own os.tmpdir() sandbox, cwd-bound, so relative `.devloop/state/...`
// targets resolve inside the sandbox and never touch this repo's real .devloop/.

function cliWork() {
  return fs.mkdtempSync(join(tmpdir(), 'atomicwrite-cli-'));
}

function run(cwd, args, opts = {}) {
  return spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8', ...opts });
}

check('CLI --stamp matches UTC ISO-8601 + trailing newline', () => {
  const cwd = cliWork();
  const target = '.devloop/state/stamp.done';
  const r = run(cwd, ['--stamp', target]);
  assert.strictEqual(r.status, 0, r.stderr);
  const content = fs.readFileSync(join(cwd, target), 'utf8');
  assert.match(content, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\n$/);
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI --artifact byte-identical to the printf/git-hash-object feeder it replaces', () => {
  const cwd = cliWork();
  const artifact = join(cwd, 'SPEC.md');
  fs.writeFileSync(artifact, 'spec content\n');
  const expectedSha = execFileSync('git', ['hash-object', artifact], { encoding: 'utf8' }).trim();
  const expected = `artifact=${expectedSha}\n`;

  const target = '.devloop/state/spec.done';
  const r = run(cwd, ['--artifact', artifact, target]);
  assert.strictEqual(r.status, 0, r.stderr);
  const content = fs.readFileSync(join(cwd, target), 'utf8');
  assert.strictEqual(content, expected);
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI --hash emits a BARE sha1 + newline (no artifact= prefix)', () => {
  const cwd = cliWork();
  const artifact = join(cwd, 'IMPORT.md');
  fs.writeFileSync(artifact, 'import content\n');
  const expectedSha = execFileSync('git', ['hash-object', artifact], { encoding: 'utf8' }).trim();

  const target = '.devloop/state/x.import-ack';
  const r = run(cwd, ['--hash', artifact, target]);
  assert.strictEqual(r.status, 0, r.stderr);
  const content = fs.readFileSync(join(cwd, target), 'utf8');
  assert.strictEqual(content, `${expectedSha}\n`);
  assert.ok(!content.startsWith('artifact='), 'bare hash must NOT carry the artifact= prefix');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI --line repeatable, joined with newline + trailing newline', () => {
  const cwd = cliWork();
  const target = '.devloop/state/stage-active';
  const r = run(cwd, ['--line', 'implement', '--line', 'my-slug', target]);
  assert.strictEqual(r.status, 0, r.stderr);
  const content = fs.readFileSync(join(cwd, target), 'utf8');
  assert.strictEqual(content, 'implement\nmy-slug\n');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI --from copies the source file bytes exactly', () => {
  const cwd = cliWork();
  const source = join(cwd, 'PLAN.md');
  const bytes = 'plan body\nwith multiple lines\n';
  fs.writeFileSync(source, bytes);
  const target = '.devloop/state/x.plan.snap';
  const r = run(cwd, ['--from', source, target]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(join(cwd, target), 'utf8'), bytes);
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI target resolution: a flag value is never mistaken for the target', () => {
  const cwd = cliWork();
  const artifact = join(cwd, 'sneaky-source.md');
  fs.writeFileSync(artifact, 'x\n');
  const target = '.devloop/state/real-target.done';
  const r = run(cwd, ['--artifact', artifact, target]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(join(cwd, target)), 'the real (last positional) target must be written');
  // the source path itself must NOT have been (over)written as a target — it stays exactly what we wrote it as.
  assert.strictEqual(fs.readFileSync(artifact, 'utf8'), 'x\n');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI usage error: --artifact with no following value', () => {
  const cwd = cliWork();
  const r = run(cwd, ['--artifact']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /--artifact requires a path/);
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI usage error: missing target', () => {
  const cwd = cliWork();
  const r = run(cwd, ['--stamp']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /missing target/);
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI usage error: content sources are mutually exclusive', () => {
  const cwd = cliWork();
  const r = run(cwd, ['--stamp', '--hash', 'somefile', '.devloop/state/x.done']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /mutually exclusive/);
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI: refuses a target outside .devloop/state/ (exit 1, nothing written)', () => {
  const cwd = cliWork();
  const target = 'specs/my-slug/SPEC.md'; // outside .devloop/state/ — must be refused
  const r = run(cwd, ['--stamp', target]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /must be under \.devloop\/state\//);
  assert.ok(!fs.existsSync(join(cwd, target)), 'refused target must not be written');
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI: an absolute target under .devloop/state/ is accepted', () => {
  const cwd = cliWork();
  const target = join(cwd, '.devloop', 'state', 'abs.done');
  const r = run(cwd, ['--stamp', target]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(target));
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI: traversal escape refused — .devloop/state/../../etc/x prefix-matches but must not resolve outside the fence', () => {
  const cwd = cliWork();
  const escapeTarget = join(cwd, '..', 'etc', 'x');
  const r = run(cwd, ['--stamp', '.devloop/state/../../etc/x']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /must be under \.devloop\/state\//);
  assert.ok(!fs.existsSync(escapeTarget), 'traversal target must not have been written');
  fs.rmSync(dirname(escapeTarget), { recursive: true, force: true });
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI --once composes with --stamp (idempotent no-op on re-run)', () => {
  const cwd = cliWork();
  const target = '.devloop/state/once.done';
  run(cwd, ['--stamp', '--once', target]);
  const first = fs.readFileSync(join(cwd, target), 'utf8');
  // a deliberate delay-free re-run: content would differ if --once were ignored (new timestamp each run)
  run(cwd, ['--stamp', '--once', target]);
  const second = fs.readFileSync(join(cwd, target), 'utf8');
  assert.strictEqual(second, first);
  fs.rmSync(cwd, { recursive: true, force: true });
});

check('CLI stdin fallback still works when no source flag given', () => {
  const cwd = cliWork();
  const target = '.devloop/state/stdin.done';
  const r = run(cwd, [target], { input: 'my-slug' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(join(cwd, target), 'utf8'), 'my-slug');
  fs.rmSync(cwd, { recursive: true, force: true });
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
