export const meta = {
  name: 'plan-review',
  description: 'Fresh-context dogfood of a devloop slice plan: distinct-lens reviewer fan-out, then an adversarial refute pass per blocking finding',
  whenToUse: 'Reviewing a slice plan (or any load-bearing doc) before build — replaces hand-prompting each fresh reviewer round. Pass the plan path as args.',
  phases: [
    { title: 'Review', detail: 'four distinct-lens fresh reviewers' },
    { title: 'Verify', detail: 'one fresh refuter per blocking finding' },
  ],
}
// DEV TOOLING for building devloop (M2, anthropic-guidance round) — not the shipped plugin.
// Codifies docs/methodology/planning.md step 4: fresh reviewers charged to verify claims against
// bytes AND propose cuts, findings routed by destination, blocking findings adversarially
// refuted by a NEW agent (a reviewer that authored a finding never grades it). The parent still
// does its own hand-review and the convergence judgment — this automates only the fan-out.

const plan = typeof args === 'string' ? args.trim() : args?.plan
if (!plan) throw new Error('pass the plan path as args, e.g. /plan-review .claude/plans/<slice>.local.md')

const FINDINGS = {
  type: 'object', required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['severity', 'summary', 'evidence', 'destination'],
        properties: {
          severity: { enum: ['blocking', 'minor'] },
          summary: { type: 'string', description: 'one-sentence defect statement' },
          evidence: { type: 'string', description: 'file:line cites proving it against the actual bytes' },
          destination: {
            enum: ['plan', 'code-or-test', 'discovery', 'provenance', 'cut'],
            description: 'where the fix lives (planning.md routing: default is NOT the plan)',
          },
        },
      },
    },
  },
}
const VERDICT = {
  type: 'object', required: ['refuted', 'reason'],
  properties: { refuted: { type: 'boolean' }, reason: { type: 'string' } },
}

// Each lens is one of planning.md's recurring finding-classes; distinct lenses catch what
// redundant identical reviewers cannot. Reviewers inherit the session model deliberately —
// the methodology requires reviewer tier >= session model for load-bearing audits.
const LENSES = [
  { key: 'bytes', charge:
    'VERIFY-DON\'T-TRUST: treat every factual claim in the plan (file:line cites, "X already does Y", '
    + 'memory-derived facts) as a hypothesis. Read the cited files, run git log/grep, confirm or '
    + 'falsify each against the actual bytes. A transcribed false premise is the highest-value catch.' },
  { key: 'consistency', charge:
    'PARALLEL-TREATMENT: hunt unjustified asymmetries between structurally-parallel things (same '
    + 'invariant handled fail-open one place, fail-closed another; a sibling arm the plan edits in one '
    + 'place and forgets elsewhere). To close a sweep, ENUMERATE every mention and classify each to '
    + 'zero remainder — never settle for a grep.' },
  { key: 'altitude', charge:
    'ALTITUDE + CUTS: the plan must state decisions, seams, and properties — not fixture matrices, '
    + 'exact flags, or enumerations that running the code would settle (those route to code/tests). '
    + 'Propose CUTS, not only gaps: flag optional branches, over-spend, and lines that change no '
    + 'decision. A reviewer asked only "what is missing" can only make a plan grow.' },
  { key: 'seams', charge:
    'INVENTED SEAMS: for every new signal/token/marker/contract the plan invents across a stage or '
    + 'component boundary, read the emitter\'s AND consumer\'s actual call sites and confirm the '
    + 'mechanism is honored on EVERY branch (including resume/degrade paths). Invented mechanisms '
    + 'have no source-of-record to contradict, so nothing else checks them.' },
]

phase('Review')
const results = await pipeline(
  LENSES,
  (lens) => agent(
    `You are a fresh-context adversarial plan reviewer for the devloop repo (cwd). `
    + `Read agents/reviewer.md section "Review methodology" and apply its directives. `
    + `Then review the plan at ${plan} under ONE lens only:\n\n${lens.charge}\n\n`
    + `Ground every finding in the repo's actual bytes with file:line cites. `
    + `Deliberate simplifications the plan explicitly justifies are NOT findings. `
    + `Severity: blocking = a builder following the plan would build something wrong or unsafe; `
    + `minor = polish. Route each finding by where its fix lives.`,
    { label: `review:${lens.key}`, phase: 'Review', schema: FINDINGS }),
  async (review, lens) => {
    const all = (review?.findings ?? []).map((f) => ({ ...f, lens: lens.key }))
    const judged = await parallel(all
      .filter((f) => f.severity === 'blocking')
      .map((f) => () => agent(
        `You are a fresh adversarial verifier in the devloop repo (cwd). A plan reviewer claims a `
        + `BLOCKING defect in the plan at ${plan}:\n\nCLAIM: ${f.summary}\nEVIDENCE: ${f.evidence}\n\n`
        + `Try to REFUTE it against the actual repo bytes and the plan's own text (the plan may `
        + `already justify the gap explicitly — deliberate is not accidental). If you cannot refute `
        + `it with evidence, it stands: default refuted=false only when the claim checks out.`,
        { label: `refute:${f.summary.slice(0, 40)}`, phase: 'Verify', schema: VERDICT })
        .then((v) => ({ ...f, verdict: v }))))
    return { judged: judged.filter(Boolean), minors: all.filter((f) => f.severity === 'minor') }
  }
)

const rounds = results.filter(Boolean)
const judged = rounds.flatMap((r) => r.judged)
const confirmed = judged.filter((f) => !f.verdict?.refuted)
const refuted = judged.filter((f) => f.verdict?.refuted)
const minors = rounds.flatMap((r) => r.minors)
log(`${confirmed.length} blocking confirmed, ${refuted.length} refuted, ${minors.length} minors`)
return { confirmed, refuted, minors }
