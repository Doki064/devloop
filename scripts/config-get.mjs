#!/usr/bin/env node
// devloop config-get — read-only CLI resolving one agent/setting override from
// `.devloop/CONFIG.md` (skills/init/references/CONFIG.md), cwd-relative. Two mutually exclusive
// modes:
//   config-get.mjs <agent-name>          — resolve `## Models` agent->model override. A skill calls
//                                           this before dispatching; non-empty stdout becomes a
//                                           per-invocation model param, empty stdout means inherit
//                                           the platform default.
//   config-get.mjs --behavior <setting>  — resolve `## Behavior` setting->value, RAW (no on/off or
//                                           other normalization — the caller branches on the literal
//                                           value cell).
// Both given at once -> fail open (print nothing), same as any other malformed-input case below.
//
// FAIL-OPEN BY DESIGN — the deliberate inverse of the gates' fail-closed posture: config is
// advisory, never a gate, so this ALWAYS exits 0 and every failure mode (missing argument, missing/
// unreadable/malformed file, missing `## Models`/`## Behavior` section, missing row, empty cell,
// literal `inherit`, both modes given at once) prints NOTHING rather than erroring. No usage/error
// messages either — an exit code that never varies has nothing for a message to signal. No
// value validation: the platform/caller handles a bad value gracefully, so this helper does not
// second-guess it.
//
// THIS HELPER MUST NEVER WRITE — reads and writes never share a helper name (standing repo
// verdict); a write mode here would need its own name, not a flag on this one.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const CONFIG_PATH = '.devloop/CONFIG.md';

// Table row `| a | b |` -> trimmed cells, leading/trailing pipe dropped. Mirrors roadmap-lint.mjs's
// cells() / section-match.mjs's line-scan idiom.
function cells(line) {
  const parts = line.split('|');
  return parts.slice(1, -1).map((c) => c.trim());
}

function isSeparatorRow(line) {
  const t = line.trim();
  return t.startsWith('|') && /^[\s|:-]+$/.test(t) && t.includes('-');
}

// Section body: lines strictly between the given `## Heading` and the next `## ` heading (or EOF).
// Same range rule as section-match.mjs's sectionBody() — not imported (that file is a CLI with its
// own exit-code contract, not a shared library). Shared by both resolvers below so the `## Models`
// and `## Behavior` table scans never duplicate the parse.
function sectionBody(lines, heading) {
  const start = lines.findIndex((l) => l.trim() === heading);
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##(\s|$)/.test(lines[i].trim())) { end = i; break; }
  }
  return lines.slice(start + 1, end);
}

// Scan a section's two-column `| key | value |` table for the first row matching `key`, returning
// its raw value cell, or '' if the section/row/value is absent. Shared table-row logic for both
// resolvers below.
function resolveRow(configText, heading, key) {
  const lines = configText.split(/\r?\n/);
  const body = sectionBody(lines, heading);
  if (body === null) return '';

  for (const line of body) {
    if (!line.trim().startsWith('|') || isSeparatorRow(line)) continue;
    const row = cells(line);
    if (row.length !== 2) continue; // malformed row — skip, never crash
    const [rowKey, value] = row;
    if (rowKey === key) return value;
  }
  return '';
}

// Resolve one agent's model override, or '' if there is none (any of the fail-open cases).
export function resolveModel(configText, agentName) {
  const model = resolveRow(configText, '## Models', agentName);
  return model === 'inherit' ? '' : model;
}

// Resolve one behavior setting's raw value, or '' if there is none (any of the fail-open cases).
// No on/off or other normalization — the caller branches on the literal value cell.
export function resolveBehavior(configText, settingName) {
  return resolveRow(configText, '## Behavior', settingName);
}

function main() {
  const args = process.argv.slice(2);
  const bIdx = args.indexOf('--behavior');
  const hasBehavior = bIdx !== -1;
  const settingName = hasBehavior ? args[bIdx + 1] : undefined;
  const agentName = hasBehavior ? args.filter((_, i) => i !== bIdx && i !== bIdx + 1)[0] : args[0];

  if (hasBehavior && agentName) process.exit(0); // both modes given — fail open, no output

  if (hasBehavior) {
    if (!settingName) process.exit(0); // missing argument — fail open, no output
  } else if (!agentName) {
    process.exit(0); // missing argument — fail open, no output
  }

  let text;
  try {
    text = fs.readFileSync(CONFIG_PATH, 'utf8');
  } catch {
    process.exit(0); // missing/unreadable file — fail open, no output
  }

  const value = hasBehavior ? resolveBehavior(text, settingName) : resolveModel(text, agentName);
  if (value) console.log(value);
  process.exit(0); // always 0 — config is advisory, never a gate
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
