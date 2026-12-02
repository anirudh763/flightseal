# HW-TRIAL-001 uncoached packet

For the facilitator. It puts together what [README.md](README.md) already defines; it adds no new tasks. All files are
synthetic. No participant has run this packet yet, so there are no results.

## Hand out

| To | Give | Do not give |
|---|---|---|
| Operator | The README's **Operator card** section only, and the three files in `operator/` | The reviewer card, the facilitator protocol, this page |
| Reviewer | The README's **Reviewer card** section only, the operator's proof ZIP, `operator/flight.tlog` and `reviewer/inspection-note.txt` (no index) | The operator card, the facilitator protocol, this page, the expected results |
| Facilitator | This page, the README's facilitator protocol, a private copy of [scorecard.csv](scorecard.csv) | |

Links in both cards point at <https://flightseal.vercel.app/flightseal/>. Give the reviewer the trial link
<https://flightseal.vercel.app/flightseal/console/#/app/verify?trial=hw-trial-001>: a tab opened from it hides **Try a sample**, which is this trial's
discrepancy run and would give the answer away. Each role uses a fresh browser profile. The trial link works only once
this change is deployed; check that **Try a sample** is absent before the session.

The trial link hides the sample but cannot lock it: a participant who edits the address to remove `?trial=…` in a new
tab can still reach it. So hand the reviewer only the trial link, never the plain console address, and stay out of the
room as the protocol plans. Note in `notes` if a participant reports seeing the sample.

## Before the session (technical validation, not participant data)

- `node newweb/tests/trial-check.mjs` (after `npm --prefix newweb run build`) seals these files by the operator card
  and by the [walkthrough](../../demo/support-case-walkthrough.md), checks them in a fresh browser context, and
  expects the discrepancy run to show one match, one changed copy and one missing file. Do not record its output in
  the scorecard.
- What the reviewer sees first, without opening Details: **Case completeness** (or **Completeness** for a list
  sealed without the support-case option), **File integrity**, **Signer trust** and **Time source**, as four rows.

## During the session

- No coaching. If you must step in, count it in `coaching_count` and describe it in `notes`.
- Timers and recorded fields: as in the README's facilitator protocol, steps 3 and 6.

## Scorecard

Use a private copy of [scorecard.csv](scorecard.csv). The committed file stays header-only: participant names,
contact details and results belong in the private research record, not in this repository.
