# HashWing inspection-support case (hashwing-proof-v2)

Status: implemented on `feat/support-case`, a draft for owner review. Extends [proof-bundle.md](proof-bundle.md)
(AD-1 to AD-4 still apply). Scope: one synthetic inspection-support case sealed in fingerprint-only mode and checked
in Verify.

## Goal

The operator seals one support case: a case ID, case type, software build reference, a short observed-behavior note,
and three expected artifacts (flight export, debug log, operator note). Any artifact may be absent. The reviewer
receives the proof ZIP and the delivered originals through their usual channel. They see, as four separate results,
whether the case is complete, whether the delivered files match, whether they trust the signer, and where the times
come from.

## Data model

The case lives in the signed report (`report.json`), the reserved last manifest item, as before. A v2 report is
written as `JSON.stringify(value, null, 2) + '\n'` with keys in this order:

| field | type and bound | source label shown to the reviewer |
|---|---|---|
| `format` | `"hashwing-proof-v2"` | — |
| `caseId` | as v1: 1–64 of `A-Z a-z 0-9 . _ -`, starting alphanumeric | — |
| `caseType` | `"inspection-support"` (the only value) | — |
| `softwareBuild` | 1–120 UTF-8 bytes, no control, bidi-control or line-separator characters, no leading or trailing space | operator reported |
| `observedBehavior` | 1–500 UTF-8 bytes, same rules | operator reported |
| `flightEnded` | ISO-8601 UTC with milliseconds, or `null` | operator reported |
| `sealedAt` | ISO-8601 UTC with milliseconds | device clock |
| `artifacts` | exactly three entries, roles in the order flight export, debug log, operator note | — |
| `inspection` | `null`, or bounded findings bound to a sealed capture (below) | parser result |

Each artifact is one of:

- `{ "role", "state": "included", "item": <manifest item number>, "sha256": <that item's digest> }`
- `{ "role", "state": "unavailable", "reason": <1–200 UTF-8 bytes> }`
- `{ "role", "state": "missing" }`

An included role names a manifest item by its signed number and digest, never by file name. File names are only
display labels and may be absent (names are off by default). One item can fill at most one role. The reserved report
item can never fill a role. Two selected originals with the same name are distinct items, so each role still points
at exactly one of them. On Verify, exact copies pair first and a changed same-name copy is never guessed onto one
item; in a list sealed entirely without names (the default) same-name files pair by size and digest. A case with missing or unavailable roles can be sealed: incompleteness is recorded, not
blocked.

`inspection` (only when the operator packaged a MAVLink inspection) holds `schema`
(`hashwing.capture-inspection.v1`), `parserRevision` (40 hex), `source: { item, sha256 }`, the counts `frames`,
`checksumFailures`, `unsupported`, `sequenceGaps` and `omitted` (whole numbers up to 2^31 − 1), and up to 30
`findings` of `{ kind, offset }`. `kind` is one of `crc`, `unsupported`, `reject`, `gap`, `duplicate` or `reorder`, and
`offset` is a byte offset inside the 16 MiB capture limit. Tracks, coordinates and raw payloads are never copied into the report.

## Trust boundary

- Everything in the report is the operator's claim, signed with the manifest. The signature shows which key signed
  it, not that the claims are true. The build reference, observed behavior and flight-end time are shown as operator
  reported, and the seal time as the device clock. A registry time is shown only when the registry was actually
  checked (unchanged `timeFields`).
- The ZIP's receipt names a public key. That key only checks the signature. Signer trust comes from the recipient's
  own trusted list (`trustForKey`), unchanged. An enclosed key is never promoted to trusted because it verifies.
- Originals never enter the ZIP or the network. They are hashed locally, as in v1.
- No analytics exist in the console. Case IDs, notes and file names are never sent anywhere; the browser test checks
  that no request body contains original bytes or case text.

## Verification order

1. Bounded ZIP validation (`openProofBundle`, unchanged): exactly three stored members, fixed names and limits,
   consistent headers, CRCs, and no duplicate or unexpected entries.
2. Signed manifest and receipt (`verifySealedManifest`, unchanged): one record, one receipt covering it, and a valid
   signature by the key used for the check.
3. Report digest and reserved marker (`readSignedReport`): the last signed item's name, marker, length and SHA-256
   must equal the bundled report bytes.
4. Versioned case schema (`validateSupportCase`, v2 only): fatal UTF-8 decoding, then the exact canonical
   re-serialisation must equal the signed bytes. That rejects duplicate keys, unknown or extra fields, reordered
   fields and non-canonical spacing. Then the bounds above, role order, and item references, each checked against
   the signed manifest's item number and digest. Unknown `format` versions are rejected. v1 reports keep their
   existing checks and lossy decoding, so every v1 ZIP that was accepted is still accepted.
5. Original comparison (`pairFiles`), then `caseStatus` for the role view.

A failure at any step stops the check, and later steps never run on unverified input.

## Pairing same-name originals

`pairFiles` now pairs named items in two passes. First, each named item takes a chosen file with that name and its
exact size and digest. Then a remaining item pairs with a remaining same-name file as Bytes differ only when exactly
one item and one file with that name are left. Otherwise those items read Missing, are marked ambiguous, and the
files read Not in the list, under the existing "Files differ or are missing" headline. HashWing does not guess which
same-name item a changed copy belongs to. Two chosen files may share a name only when the list has at least that many
items with that name. With unique names the result is the same as before.

## The three Verify results

- **Case completeness** (new, v2 only): one row per role.
  - Delivered and matches item N.
  - Delivered copy differs from item N: request the exact sealed copy.
  - Included when sealed as item N, not delivered: request it.
  - Unavailable when sealed, with the operator's reason: no file to request.
  - Not provided when sealed: request it and a new seal if it is needed.

  "Included at sealing but omitted by the recipient" comes from the manifest comparison. "Unavailable at sealing"
  comes from the signed report. The two never share wording.
- **File integrity**: the existing counts line and table.
- **Signer trust**: the existing trust line. Strict Verified still needs a trusted key.

Inspection findings are shown only when their source item matches a delivered file. Otherwise the reviewer sees
"Findings withheld: their source capture (item N) was not delivered or differs".

## Sealing rules

The support-case fields appear only once the operator ticks **Inspection support case**, which needs a case ID. Each
role is a select over the selected originals ("Not included" by default). A role left out is Missing, unless the
operator chooses Unavailable and gives a reason. If an inspection was packaged, its capture must stay selected and
must hash to the digest the inspector recorded. If the capture was removed from the selection, the findings are
cleared and a notice says so. If the capture's bytes changed, sealing stops and asks for a new inspection. Findings
are validated and bounded before they are signed.

## Backward compatibility

- Unchanged: FLTSEAL1, receipt v1, manifest v1, the native CLI, `docs/verifier.js` and its verdicts, the three-member
  ZIP and its limits, the reserved signed report item, and the 99-original ceiling.
- A proof bundle without the support-case box ticked still writes `hashwing-proof-v1`. v1 ZIPs and standalone Verify
  (a `.manifest.fseal` plus a pasted receipt) behave as before. The only change they see is the same-name pairing above.

## Not built

A shared case service. The ZIP plus independently delivered originals stays the transport. See
[docs/demo/support-case-walkthrough.md](../demo/support-case-walkthrough.md) for what such a service would store and
what would justify it.
