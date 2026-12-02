# Threat model

## Who is involved

- **Sealer**: the software that writes the log (on the drone's companion computer or the ground station). It holds the
  Ed25519 signing key.
- **Holder**: whoever stores the log file afterwards, usually the operator or pilot. The holder can read, copy, edit
  and rewrite the file.
- **Witness**: whoever receives the receipts while the flight is being logged: an investigator, the operator's
  company, an insurer, a regulator. The witness stores receipts somewhere the holder cannot change.
- **Verifier**: anyone with the log, the witness's receipts and the sealer's public key, obtained independently
  (not from the holder).

## What is protected

The records written after sealing starts: their contents, their order and their completeness up to the last receipt.

## Attacks

| Attack | Result | Why |
|---|---|---|
| Disk damage, flipped bits | detected, record named | CRC-32 over each record |
| Edit a value, leave the checksum | detected, record named | CRC-32 |
| Edit a value and recompute its checksum | detected, record named | the SHA-256 link no longer matches |
| Delete, reorder or duplicate a record | detected, record named | sequence numbers, then links |
| Delete records from the end | detected if a receipt covers them | the receipt's count is larger than the log |
| Edit, then recompute every link and checksum | detected if a receipt covers the edit | the receipt's head no longer matches |
| Forge or alter a receipt | detected, reported as UNVERIFIED | Ed25519 signature, checked against the trusted public key only; a forged receipt says nothing about the log |
| Present a receipt signed by another key | detected, reported as UNVERIFIED | the key must equal the one the verifier trusts |
| Hand over a weak public key (small-order or non-canonical) with receipts forged under it | refused: "This public key is weak and can't prove anything" (CLI exit 2, no report) | under such a key `R` = small-order point, `S` = 0 verifies for any message in OpenSSL 3.5.9 and 4 and in Chromium 153 WebCrypto; every verifier rejects these keys before checking a signature |
| Crash in the middle of writing | not tampering | a torn final record; `fseal recover` trims only that |
| Edit records written **after the last receipt** | **not detected** | the holder can rebuild that part of the chain |
| Edit or fake data **before** it is sealed (spoofed GPS, altered sensor) | **not detected** | sealing proves what was written, not that it was true |
| Steal the signing key **and** replace the witness's receipts | **not detected** | both trust anchors are gone |
| Steal the signing key only | detected for everything the witness already holds | old receipts still pin the old log |

## Assumptions

- In Seal & send the verifier's trusted key is the one inside the receipt message they pasted. That is out of band
  only if they received the message from the sealer at sealing time and kept it; a message that arrives together
  with the file proves nothing. Without a saved signing key each file has its own key, discarded after sealing, so
  nothing links two flights to one operator.
- SHA-256 is collision resistant and Ed25519 signatures cannot be forged without the private key of a strong
  public key. Weak keys (the 8 small-order points and every non-canonical encoding, 48 encodings in
  `tests/fixtures/ed25519-weak-keys.json`) are refused, because OpenSSL and Chromium accept forgeries under them.
  Measured 2026-11-17: the OpenSSL 3.5.9 CLI and `fseal` linked to OpenSSL 4 accepted the forgery; headless
  Chromium 153 WebCrypto accepted all 14 forged fixture receipts; Node 24 (bundled OpenSSL 3.5.9) rejected them.
- The verifier gets the sealer's public key out of band (for example, registered with the operator's company), not
  from the holder.
- Trusted-company pins live in `localStorage` on the origin that served the console: `flightseal.vercel.app` (the
  public link) or, for the older copy, `anirudh763.github.io`, and the two never share pins
  ([HOSTING_MIGRATION.md](HOSTING_MIGRATION.md)). On `anirudh763.github.io`, GitHub Pages serves the owner's
  other project sites from that same origin, so a hostile or compromised sibling site could write, change or delete
  pins. The console drops an entry whose fingerprint is not the SHA-256 of its stored key, and any malformed entry,
  but that only catches a mismatched pair: a sibling site can still write a self-consistent pin for its own key, and
  that key would then read as trusted. It can also delete a compromised mark, and a compromised entry that is
  corrupted (for example, its date is missing) is dropped like any malformed entry. The mitigation is a dedicated
  origin for the console (deferred).
- A pin reads as trusted only with `confirmedAt`, the time the user ticked "I confirmed this fingerprint through a channel I already knew"
  (R34). That tick is the user's own statement, stored in the same `localStorage`; HashWing can't check it, and a
  sibling site can write a "confirmed" pin just as easily (same caveat as above). Pins saved before the tick existed
  read "Files match · signer not confirmed" until re-added with the box ticked. A profile backup does not carry pins
  or compromised marks, so they don't move to another browser (not in scope).
- Jobs (the "Sealed on this device" list at the bottom of Seal) live in IndexedDB on the same shared origin. A job holds
  the job reference, package name, file count and size, receipt message (which includes the public key and, for one
  file, its name, size and SHA-256) and sealed time; never file contents or private keys. A sibling site could read or
  change them. The console drops malformed rows on read but cannot detect a well-formed altered one (for example, a
  receipt message carrying a different public key), and Export and Resume return whatever is stored. The evidence is
  the package downloaded at sealing time, not the job row, and Verify never reads jobs. Jobs sealed without a local profile belong to one shared guest scope, so anyone
  using the browser without a profile sees them. Removing a local profile deletes its jobs database.
- Receipts reach the witness promptly. The gap between receipts is the window an attacker can rewrite, so a
  deployment chooses `--every N` to match how much of a flight it can afford to leave unprotected.

## Durability claims

- Records acknowledged by `sync()` survive a process crash: the kill -9 test kills a writer at 25 random moments and
  checks that every acknowledged record is still there.
- A final record cut short at any byte offset is detected and trimmed; nothing else is ever truncated.
- Behaviour on real power loss depends on the disk honouring `fsync` and is not tested here.

## Timestamps

Timestamps are stored exactly as the source gives them and are not trusted. Flight-controller clocks reset at boot
and different sources disagree, so order and completeness rest on sequence numbers. `fseal verify` counts timestamps
that go backwards so an analyst can look at them.

## Receipt registry (optional server)

`registry/` and `infra/` describe an optional witness server (see [docs/aws/ARCHITECTURE_AWS.md](../docs/aws/ARCHITECTURE_AWS.md)).
It has not been deployed to real AWS. It stores only commitments: org, key fingerprint, head, count, the time the
server received the receipt, idempotency records and share/withdrawal/deletion state. It never receives the log,
file names, manifests, salts, per-file digests, GPS or notes.

| Attack | Result | Why |
|---|---|---|
| Register a receipt for another company | refused (403) | the org comes only from the verified token; a body `org_id` is a 400; the key must be enrolled in the caller's org |
| Register a forged or altered receipt | refused (422) | Ed25519 verification against the receipt key, which must be the org's active enrolled key; S ≥ L and non-canonical points are rejected |
| Enroll an attacker's key | refused unless the attacker is an admin of that org | admin role, a single-use 5-minute challenge bound to the admin's `sub`, signed by the new key; replacing the active key needs `confirm_replace` |
| Keep registering with a stolen key | stopped once reported | `POST /v1/keys/{fp}/compromised`; earlier registrations keep their server-received time |
| Rogue admin or stolen admin sign-in mints a pilot signer (Option B, off by default) | refused at the recipient, not at the registry | an admin role alone can't sign an authorization, but an admin can replace the org's company key with one they hold (`POST /v1/keys` with `confirm_replace`, as in "Enroll an attacker's key") and then authorize pilot keys the registry accepts. The protection is the recipient's pin: those proofs read "signer not confirmed" because the recipient pinned the real company key (design §8; the recipient check is `trustForProof` in `newweb/src/trusted-keys.mjs`, built behind `PILOT_AUTHORIZATION_ACCEPTED = false`, and it needs a confirmed pin with `pilotKeys` on). The replacement shows in the key list as "Replaced on" |
| Keep registering with a stolen or retired pilot key | stopped once retired or marked compromised, and at `not_after` | registry refuses it with `key_not_active` (state, `not_after` against the registry clock, and parent company key checked inside the registration transaction) |
| Stolen or retired pilot key, recipient side | **not detected by recipients** until `not_after` (≤ 30 days, default 14) | recipients never see registry key state; only a recipient's own compromised mark stops it earlier. The Verify half is built but switched off (`PILOT_AUTHORIZATION_ACCEPTED = false` in every build, so pilot proofs read "signer not confirmed"); with it on, `not_after` is compared with the verifier's own clock, never the seal time (`newweb/tests/pilot-verify.test.mjs`) |
| A receipts file carries an `Authorized by company key:` line (Option B) | fails closed | `fseal verify` and `docs/verifier.js` skip lines that start with it at column 0, never check them and print "Pilot authorization not checked by this verifier" before `RESULT:`; RESULT and exit status are those of the file without the line, so a pilot-signed receipt stays UNVERIFIED (exit 3) against the company `--pubkey`. A file with only such lines is still refused ("contains no receipts", exit 2). Before this, such a file was refused as "not a receipt" (exit 2). Cross-checked byte for byte in `tests/web/verifier.test.mjs` |
| Replay a pilot challenge or authorization | refused | challenges are single use, 5 minutes, bound to `sub` and `kind`; a fingerprint once seen in an org is never enrolled again, and tombstones keep it after a restore |
| Reuse an authorization in another org | refused unless that org's active company key is the same key | `company_key` must be the org's `ACTIVE_KEY` |
| Reuse a signature across formats | refused | distinct prefixes: `fseal-receipt v1`, `hashwing-key-enroll v1`, `hashwing-pilot-key-enroll v1`, `hashwing-pilot-authorization v1`; tested with one key in every checker |
| Enroll a weak pilot key, or the company key as a pilot key | refused (422) | weak keys fail the challenge signature and the authorization check; `pilot_key` equal to `company_key` is `bad_authorization` |
| Exceed 50 pilot keys under concurrent enrolls | refused (409 `pilot_key_limit`) | `PILOT_COUNT` is incremented in the enroll transaction with condition `n < 50`; only usable pilot keys hold a slot (ended or orphaned ones are retired, one conditional transaction each, when an enroll hits the cap), so the count always equals the active pilot keys and two racing enrolls never share one freed slot |
| Block revocation by switching an org off | refused | retire and compromise ignore `PILOT_KEYS_ORGS`; switching off frees no slots and changes no key |
| Keep using an envelope after a pilot leaves | stopped | `POST /v1/epoch` invalidates every outstanding envelope |
| Replay a registration to resurrect a withdrawn share or a deleted registration | no effect | a retry returns the original ack (or 410) and never creates a share |
| Restore an old backup to bring back withdrawn shares | refused until tombstones are applied | `RESTORED_FROM` closes every route (503) until `apply_tombstones` writes its marker |
| Retry a lost share, or re-send a lost registration, after a restore | **not prevented** | if the share and its idempotency record were both created after the backup, the same client retry returns 201 active with a fresh 30 days (past its original expiry, so an expired link works again); a lost registration re-sent gets a new `received_at`. Fix decided, not built: the security journal (spine AD-20) restores the original times |
| Guess a share link | infeasible | 256-bit random token; only its SHA-256 is stored; unknown, withdrawn, expired and deleted links give the same 404 |
| Read state during a store outage | refused (503) | every read of share, registration, key or restore state fails closed |
| Run up the bill | **not prevented** | stage throttling bounds the rate; a budget only alerts and does not cap spend; an operator can pause all traffic reversibly (`TrafficPaused=true` sets both throttles to 0, data kept), synthesised only and not verified on AWS ([COST.md](../docs/aws/COST.md)) |
| Keep a member's identity in the registry for good | limited to 90 days | `enrolled_by` on KEY items and key tombstones is scrubbed 90 days after enrollment, daily and before a restore reopens; expired challenges and envelopes are deleted. Backups (35 days), Cognito and 7-day logs are outside it |
| List or withdraw another company's share links | refused | `GET /v1/shares` lists only the caller's org index and is admin only; withdraw by id needs the share's org and registration to match the caller's org and the path, else the identical 404; no raw token is stored or returned |
| A compromised AWS account or Cognito administrator | **not detected** | they can rewrite the table, which is the witness record |
| Time the registry says it received a receipt | trusted only as far as the operator | `received_at` is the server's clock, not a timestamp authority |
