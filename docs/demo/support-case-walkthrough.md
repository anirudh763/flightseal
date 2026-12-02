# Inspection-support case: 90-second walkthrough

All files here are synthetic. This walkthrough uses the existing trial set in
[docs/trial/hw-trial-001/](../trial/hw-trial-001/) and the design in
[docs/designs/support-case.md](../designs/support-case.md).

## Start

From the repository root, with Node.js 24 (only Node is needed; this serves the committed console build):

```sh
node tests/web/serve.mjs 4173 /flightseal
```

Open `http://127.0.0.1:4173/flightseal/console/#/app/protect`. Use a second, fresh browser profile (or a private
window) as the recipient.

## Sequence (about 90 seconds)

1. **Seal (sender, 30 s).** Seal opens on **Large files: fingerprint only**. Select `flight.tlog` and
   `inspection-note.txt` from `docs/trial/hw-trial-001/operator/`. Enter case ID `HW-TRIAL-001` and tick
   **Inspection support case**. Enter a software build such as `PX4 v1.15.2 (synthetic)` and an observed behavior
   such as `Unexpected landing during a roof pass`. Set **Flight export** to `1. flight.tlog` and **Operator note**
   to `2. inspection-note.txt`. Set **Debug log** to Unavailable and enter the reason `Overwritten on the next flight`.
   Under More options, tick **Include file names**. Press **Seal the list**, then **Download proof bundle**.
2. **Switch (5 s).** Open the fresh recipient profile at `#/app/verify`. Nothing from the sender's profile (keys,
   trusted list, drafts) is present there.
3. **Import (15 s).** Choose `HW-TRIAL-001.hashwing.zip` as the proof bundle. As originals, choose `flight.tlog`
   and the **reviewer** copy `docs/trial/hw-trial-001/reviewer/inspection-note.txt`, which has the same name but
   different bytes. Press **Check files**.
4. **Explain (40 s).** Four separate results:
   - **Case completeness: Incomplete, 1 of 3.** The flight export is delivered and matches item 1. The operator note
     is a delivered copy that differs from item 2: request the exact sealed copy. The debug log was unavailable
     when sealed, with the operator's reason. That is different from a file that was sealed and then not sent,
     which would read "Included when sealed as item N · not delivered".
   - **File integrity: 1 match · 1 differs.** A difference means only that the bytes are not the sealed bytes. It
     is not proof of tampering.
   - **Signer trust: not confirmed.** The ZIP's key checked the signature, but the recipient has not confirmed it
     through a channel they already know, so the headline stays short of Verified. The key inside a bundle is never
     trusted automatically.

   - **Time source: Seal: device clock · No trusted timestamp.** The times are labelled by source. Under Details,
     the flight end and the build and behavior notes are operator reported, the seal time is the sender's device
     clock, and the registry time reads "Not registered" because no registry was checked.

## Where the verification happens

| step | code |
|---|---|
| bounded ZIP read: three fixed stored members, no duplicates or extras | `newweb/src/proof-bundle.mjs:58` (`openProofBundle`), called at `newweb/src/main.jsx:1287` |
| signed manifest and receipt, against the key used for the check | `docs/manifest.mjs:84` (`verifySealedManifest`), called at `newweb/src/main.jsx:2855` |
| report digest and reserved marker | `newweb/src/proof-bundle.mjs:31` (`readSignedReport`), called at `newweb/src/main.jsx:2868` |
| v2 schema: strict UTF-8, exact canonical bytes, roles, item references | `newweb/src/support-case.mjs:93` (`validateSupportCase`), dispatched at `newweb/src/proof-bundle.mjs:43`; byte compare at `newweb/src/support-case.mjs:126` |
| original comparison | `newweb/src/recipient-trust.mjs:209` (`pairFiles`), called at `newweb/src/main.jsx:2878` |
| signer trust from the recipient's own list | `newweb/src/main.jsx:2880` (`trustForKey`) |
| case completeness | `newweb/src/support-case.mjs:133` (`caseStatus`), called at `newweb/src/main.jsx:2882` |

## A defect caught by a regression test

**Failure.** Before this change, `pairFiles` paired a named item with the first chosen file of that name. A case
with two originals both named `photo.jpg` had two problems:

- **Both delivered:** Verify refused with "Two chosen files have the same path".
- **One changed copy delivered:** it was silently reported as a changed copy of item 2, even though item 3 had the
  same name. The tool picked one, without evidence.

This was reproduced on `main` before the fix:

```
same-name pair throws: Two chosen files have the same path: photo.jpg. Choose one.
changed copy guess: [ 'missing', 'bytes-differ', 'missing' ]
```

**Fix.** Named items now take a same-name file with the exact size and digest first. A leftover pairs as Bytes differ
only when exactly one item and one file with that name remain. Otherwise the items are marked ambiguous, and the
headline is "Files differ or are missing" (`newweb/src/recipient-trust.mjs:236`).

**Tests.** `newweb/tests/support-case.test.mjs:127`, `:134` and `:140` cover pairing at the unit level, and the browser flow
`newweb/tests/support-case-flow.mjs` ("two delivered files sharing a name …") covers it end to end.

## For Accendero: the failure, the fix and the test

The failure is above. A verifier guessed which same-name file a changed copy belonged to. A reviewer would then
request the wrong artifact, and the screen gave no hint that it was a guess. The fix makes the tool refuse to guess
and say so. The tests pin both directions: two exact copies with the same name match, and a single changed copy is
never assigned to a particular item.

## For Amazon: hashing, limits and a future case service

- **Local hashing.** Originals never leave the device. The browser worker reads 4 MiB slices into a reused
  WebAssembly heap and hashes them with OpenSSL SHA-256 ([MANIFEST_MODE.md](../MANIFEST_MODE.md#implementation)).
  Only sizes, digests and optional names are signed.
- **Large-file limits.** A list holds up to 100 files: 99 originals when the report takes one slot. Each file is
  measured in bytes up to 15 digits. On one M1 Pro, hashing a file larger than 2 GiB ran at about 157–172 MiB/s, with
  about 14–27 MiB of extra browser memory (MANIFEST_MODE.md, measured 2026-11-17). That is one machine, not a
  guarantee. The proof ZIP itself is capped at about 386 KiB.
- **What a shared case service would store.** The same commitments the optional registry design already limits
  itself to: org, key fingerprint, chain head, count and received time. Optionally it could add the case ID and
  role states, never originals, notes or file names
  ([ARCHITECTURE_AWS.md](../aws/ARCHITECTURE_AWS.md)).
- **What would justify building one.** Evidence from a pilot that delivery through the reviewer's normal channel
  fails in practice, for example lost ZIPs, recipients who cannot keep receipts, or a need for an independent
  received time. Without that evidence, the ZIP plus independently delivered originals is enough, and it adds no
  hosting or retention duty.

## Demo-ready versus pilot-ready

- **Demo-ready (this change).** A facilitator can run the sequence above with synthetic files, and the browser flow
  test proves each verdict with the real verifier.
- **Pilot-ready (not done).** An operator and a reviewer use an approved asset set and their normal delivery
  channel. Measure three things: time to decision, whether the follow-up requests are correct, and whether the
  reviewer tells a file match apart from signer trust. Use the
  [trial protocol and scorecard](../trial/hw-trial-001/README.md). No human trial has been run for this case type,
  so there are no human results to report.
