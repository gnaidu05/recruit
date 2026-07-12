# Fresher Recruitment Engine

A recruitment-operations app that tracks every fresher candidate's application
through a fixed hiring pipeline and advances each one only when its stage gate
is met.

**Try it:** it's a static site — no build step.

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

The console runs in demo mode on sample data (persisted in your browser's
localStorage); "Reset demo data" restores the samples. In production the same
engine runs against the Supabase tables in
[`supabase/recruitment-schema.sql`](supabase/recruitment-schema.sql).

## Working the pipeline in the console

- **+ New job** — define a role and its gate criteria (eligible degrees,
  branches, batch years, CGPA cutoff, assessment cutoff, required interview
  rounds, required approvals).
- **+ New application** — add a candidate to a job. The same person (matched
  by email) keeps one candidate id across jobs and can hold at most one
  application per job.
- **Import CSV** — bulk-upload candidates. Paste CSV or pick a file; a header
  row with `name`, `email` and `job` (job id or exact title) is required, and
  `degree`, `branch`, `gradYear`, `cgpa`, `complete` are optional. Every row
  is validated independently and the result is an exact split — imported vs
  skipped, each skip with its line number and reason.
- **Bulk status updates** — tick the checkboxes (or select-all) and use the
  bulk bar: *Advance selected* (gate-checked per application), *Hold* /
  *Reject* (one reason, recorded on every affected application), *Release*.
  The result reports done / unchanged / not found, naming the unchanged
  applications and why. A bulk advance can never issue an LOI.
- **Move candidates between buckets** — open an application's details and use
  the *Update record* section to record the evidence the next gate reads:
  eligibility fields at Application, the assessment score at Assessment,
  per-round completion and panel recommendations at Interview, and offer
  extension / acceptance / approvals at Interim Offer. Recording evidence
  never moves the stage by itself — it opens the gate, and the **Advance**
  (or **Issue LOI**) action crosses it.

## The unit of work: an application

One **application** = one candidate applied to one job. A candidate may have
several applications open across different jobs at once — each is tracked and
advanced independently (`unique (candidate_id, job_id)` in the schema), and one
application's status never leaks into another's.

## The pipeline

Every application moves through five stages, **in order, never skipping**:

| # | Stage | Meaning |
|---|-------|---------|
| 1 | Application | Candidate has applied. |
| 2 | Assessment | Invited to / has taken the screening assessment. |
| 3 | Interview | Scheduled for / has completed the interview round(s). |
| 4 | Interim Offer | Provisional offer extended, awaiting acceptance. |
| 5 | Letter of Intent | LOI issued — the terminal positive stage. |

An application that fails a gate moves to a **held** or **rejected** status
with the reason recorded (the engine refuses a hold or rejection without one).
It never silently disappears.

## Stage gates

Advancement is gated; the gate reads evidence on the application record, and
**missing evidence is never a pass** (a "completed" assessment with no recorded
score does not clear the gate).

| Transition | Gate |
|------------|------|
| Application → Assessment | Application form complete **and** eligibility met: degree, branch, graduation year, CGPA ≥ cutoff. |
| Assessment → Interview | Assessment completed **and** score ≥ cutoff. |
| Interview → Interim Offer | Every required round complete **and** each panel recommendation is `proceed`. |
| Interim Offer → LOI | Candidate accepted the interim offer **and** every required approval is recorded. |

**Issuing the LOI is final and irreversible.** It happens only through
`issueLoi()` with an explicit confirmation (the caller must pass the
application's own id), for a named application — never through `advance()`,
never as part of a batch, never as a side effect of a status query. The
console asks you to type the application id to confirm.

### Configurable thresholds

The specific numbers are **defaults, configurable per job** via
`job.criteria`; the engine's `DEFAULT_CRITERIA` is only the fallback. Confirm a
job's live criteria before relying on the defaults.

```js
criteria: {
  degrees: ["B.E.", "B.Tech", "M.Tech", "MCA"],
  branches: ["CSE", "IT", "ECE"],      // empty = any branch
  gradYears: [2025, 2026],
  minCgpa: 7.0,                        // 10-point scale
  assessmentCutoff: 65,                // percent
  requiredRounds: ["Technical", "HR"],
  requiredApprovals: ["HR Lead", "Engineering Head"],
}
```

## Batch operations report the exact split

"Advance all ready" advances each gate-met **active** application exactly one
stage and returns `{ advanced, notReady, excluded }`:

- **advanced** — moved one stage (with from/to),
- **notReady** — gate unmet, with every unmet reason listed,
- **excluded** — held/rejected applications, plus applications whose next stage
  is the LOI (those are reported as *ready for LOI* and must be issued
  individually, by name).

Every application in the batch appears in exactly one bucket, so a partial
success is always reportable precisely: "4 advanced, 4 held on unmet gates, 3
excluded — and why".

## Structure

| File | Role |
|------|------|
| `index.html` | The recruiter console. |
| `assets/js/recruitment-engine.js` | Pure pipeline logic — stages, gates, advance/hold/release/reject, explicit-only `issueLoi`, `batchAdvance`, `createApplication` + evidence recorders (`updateProfile`, `recordAssessment`, `recordRound`, `recordOffer`), audit history, `summarize`. No DOM, no network. |
| `assets/js/recruitment-data.js` | Demo jobs and applications, including the trap cases (missing score, missing approval, one candidate with two applications). |
| `assets/js/recruitment-ui.js` | Console rendering and actions: creation forms, per-stage evidence controls, gated stage moves. All user-entered content is escaped before `innerHTML`. |
| `assets/css/recruit.css` | Standalone stylesheet with light/dark support. |
| `supabase/recruitment-schema.sql` | Production tables + triggers enforcing the same rules server-side. |
| `scripts/test-recruitment.js` | Engine test suite: `node scripts/test-recruitment.js`. |

## Production notes (Supabase)

1. Create a free [Supabase](https://supabase.com) project and run
   `supabase/recruitment-schema.sql` in *SQL Editor → New query*.
2. Grant access by inserting rows into `public.recruiters` (dashboard or
   service role): only listed signed-in users can read or write recruitment
   data — nothing is publicly readable.
3. The database enforces the rules independently of the client: a trigger
   blocks stage skips and regressions, the LOI transition requires an accepted
   offer plus an explicit `loi` payload, held/rejected rows must carry a
   reason, and every stage/status change is logged to
   `recruitment_stage_events` automatically.

## Tests

```bash
node scripts/test-recruitment.js
```

65 assertions covering the gates, the no-skip rule, explicit-only LOI
issuance, hold/reject reasons, batch splits, bulk status updates, per-job
application independence, and the create/record-evidence lifecycle from a
blank application to an issued LOI.
