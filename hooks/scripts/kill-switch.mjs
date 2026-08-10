#!/usr/bin/env node
// devloop kill-switch — emergency brake. While `.devloop/state/kill` is a live marker (a plain
// FILE — presence-only, content never read), this PreToolUse hook denies EVERY call it receives,
// with no exceptions. The user creates/removes the marker out-of-band; the pipeline never touches
// it, so tool_name/tool_input are never consulted — unlike stage-guard.mjs and heal-guard.mjs,
// which dispatch on the tool to allow specific calls, this hook is the deliberate inverse: it
// allows nothing while armed. Do NOT template this off stage-guard's tool-name dispatch — a build
// that special-cases any tool (e.g. NotebookEdit) here is wrong.
//
// No staleness ceiling (unlike stage-active's 1h bound): a stray marker is crash residue that
// self-heals; this one is a deliberate human brake and must wedge until a human removes it.
//
// Fail polarity is the documented INVERSE of the sibling gates' fail-open readMarker: this is a
// brake, so an AMBIGUOUS marker state (stat fails with something other than "the path just isn't
// there") answers DENY, not allow.
//  - statSync succeeds and isFile() → DENY (armed).
//  - isFile() false (a directory sits at the path) → allow, silently. Defense-in-depth for a
//    near-unreachable case given the reserved-slug convention.
//  - stat throws ENOENT or ENOTDIR → allow, silently. ENOTDIR matters: this hook fires on every
//    plugin-loaded session's every call, and a repo where `.devloop` or `.devloop/state` exists as
//    a FILE (not a directory) must not false-halt every session.
//  - stat throws anything else (EACCES, EIO, …) → DENY. Fail-closed: an unreadable marker is an
//    ambiguous state, and a brake answers ambiguity with deny.
import { statSync } from 'node:fs';

const MARKER = '.devloop/state/kill';

function armed() {
  let st;
  try {
    st = statSync(MARKER);
  } catch (e) {
    return e.code !== 'ENOENT' && e.code !== 'ENOTDIR'; // ambiguous stat failure → armed (deny)
  }
  return st.isFile();
}

function deny() {
  // Deliberately never names the marker path nor any clear/remove/bypass instruction — this
  // reason is delivered to the model that was just denied, and a brake that teaches its own
  // release only stops agents that were not trying (mirrors stage-guard.mjs's own deny() reasons).
  const reason = 'devloop kill switch is armed — halt all work and finish by composing the Stop ' +
    'report; do not retry this or any other call.';
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
}

function main() {
  if (armed()) return deny();
}

main();
