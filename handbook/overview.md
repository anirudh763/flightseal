# Overview

Moved from the README on 2026-11-28; the wording is unchanged.

HashWing seals a drone flight log so that a later edit, deletion or reordering of its records is detected, and lets
someone else check it in their own browser without uploading anything. It chains every record with SHA-256 and issues
Ed25519-signed receipts for a second party to keep; it does not prove the data was true before sealing.

**Names.** HashWing is the product and its web console. FlightSeal is this repository, the `fseal` command-line tool
and the `FLTSEAL1` file format.

**Live demo:** [flightseal.vercel.app](https://flightseal.vercel.app/flightseal/console/) (static and browser-only). The older
GitHub Pages copy still runs; see [HOSTING_MIGRATION.md](HOSTING_MIGRATION.md).

**Run it locally** with Node.js (checked with Node 24); this serves the committed console build:

```sh
node tests/web/serve.mjs 4173 /flightseal   # then open http://127.0.0.1:4173/flightseal/console/
```

![HashWing console at 1440 px wide, offering Seal files, Verify files and Try a sample](../docs/assets/hashwing-console-1440.png)

**Who keeps the receipts.** Receipts are exported as local files. The protection depends on the recipient or another
third party keeping their own copy, apart from whoever holds the log. The public demo has no deployed registry. A
receipt check shows that the log matches what was signed by the key used for the check; whether that key belongs to a
particular pilot or company depends on how you came to trust it.

![ci](https://github.com/anirudh763/flightseal/actions/workflows/ci.yml/badge.svg)

Flight-log reviews need a way to spot changes after a log is collected. HashWing checks sealed records and independently retained signed receipts, with file processing kept on the reviewer’s device. It helps reviewers identify the first detected inconsistency; it does not establish sensor truth, operator identity or events before sealing.

Local flight-log integrity, verified in your browser. The repository and `fseal` CLI retain their existing names; FLTSEAL1 and receipt v1 stay compatible.

**A post-download seal and reference file format for drone flight logs: edit, delete or reorder one record and
verification fails when checked against receipts held elsewhere.**

Status: public beta (0.1.0), maintained by one student on a best-effort basis. To report a way to fool verification,
see [SECURITY.md](../SECURITY.md), which also lists what is in and out of scope; contributions:
[CONTRIBUTING.md](../CONTRIBUTING.md).

Drone flight logs end up as evidence: after a crash, an airspace violation, an insurance claim or a delivery dispute,
someone has to decide whether the log in front of them is the log the drone wrote. A hash of the whole file only
shows that it changed since the hash was taken, not where, and whoever holds both the file and the hash can replace
both.

HashWing chains every record to the one before it, and every few thousand records a signed receipt goes to someone
else (an investigator, the operator's company, an insurer). Later, anyone with the log, the receipts and the drone's
public key can check that nothing was changed, removed or reordered since sealing, and find the exact record where
tampering starts. In this repository a log is sealed after it is downloaded from the drone; nothing before that
moment is covered. Raw PX4 `.ulg` import preserves source bytes in bounded chunks; the older Python converter
instead selects decoded records. The format is append-only and `fseal append` reads any
`timestamp<TAB>payload` stream, so sealing on the drone or ground station while the log is written is possible, but it
has not been tried.

C++17 core (OpenSSL SHA-256 and Ed25519), Python tools for PX4 flight logs, tests under AddressSanitizer and UBSan.
