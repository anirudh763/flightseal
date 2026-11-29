# HashWing

HashWing lets a drone operator seal flight logs and case files on their own device, so that a reviewer, such as an
insurer or investigator, can check in their own browser which files are complete, unchanged and signed by a known key.
HashWing is the product; FlightSeal is this repository, its `fseal` command-line tool (CLI) and its file format.

![ci](https://github.com/anirudh763/flightseal/actions/workflows/ci.yml/badge.svg)

**Live:** [flightseal.vercel.app](https://flightseal.vercel.app)

![HashWing console at 1440 px wide, offering Seal files, Verify files and Try a sample](docs/assets/hashwing-console-1440.png)

## The problem

After an unexpected landing or a damage claim, an operator sends flight logs and inspection notes to someone who was
not there. The reviewer cannot tell whether a file is the one written on the day or a later export, re-save or edit.
Today the usual answer is trust in the sender, or a hash taken after the fact, which says nothing about earlier
changes. When a copy differs, nobody can say which file to ask for.

## The idea

Seal the files when they are produced, and give the reviewer something the sender cannot quietly rewrite later. A
flight log becomes a hash chain, and short signed receipts over it are kept by someone else. A set of files becomes
a signed list of SHA-256 fingerprints packed into a proof ZIP. Hashing stays on the device because the files are
often large or confidential, and because a check that needs an upload asks the reviewer to trust the uploader.

## How it works

```mermaid
flowchart LR
  A["Operator seals on their device"] --> B["Proof ZIP and receipt"]
  A --> C["Original files"]
  B --> D["Operator's own channel: email, drive, courier"]
  C --> D
  D --> E["Reviewer verifies on their device"]
  E --> F["Case completeness"]
  E --> G["File integrity"]
  E --> H["Signer trust"]
```

1. The operator adds files on Seal, fills in the case details and downloads a proof ZIP; nothing is uploaded.
2. The proof ZIP and the originals travel by the operator's own channel; HashWing does not carry them.
3. The reviewer chooses the proof ZIP on Verify and adds the originals; hashing runs in their browser.
4. Case completeness says which expected files arrived, File integrity says which match their fingerprints, and
   Signer trust says whether the signing key is one the reviewer confirmed through a channel they already know.

## Try it

With Node.js 24, from the repository root:

```sh
node tests/web/serve.mjs 4173 /flightseal
```

Open `http://127.0.0.1:4173/flightseal/console/` and press **Try a sample**. The synthetic support case
[HW-TRIAL-001](docs/trial/hw-trial-001/README.md) is checked against the files a reviewer received: it reads Files
differ, with one of three expected files delivered and matching, one copy changed, and the signer not yet trusted.
The [90-second walkthrough](docs/demo/support-case-walkthrough.md) seals the same case by hand and explains each
result. CLI steps are in the [operator guide](handbook/operator-guide.md#quick-start).

## Evidence

- [363,732 records/s](docs/bench/2026-11-28-linux-ci-80ab5ff/summary.md) sealed, made durable every 1,000 records
  (median of 5 runs on a GitHub Linux runner; speed, not durability proof).
- [93 ms](docs/bench/2026-11-28-linux-ci-80ab5ff/summary.md) to verify a 64,542-record flight from PX4, an
  open-source drone autopilot, with its receipts and trusted key.
- [25 forced kills](tests/test_fseal.cpp) (`kill -9`) in the middle of writing, with no acknowledged record lost.

## Design decisions

- Chose receipts kept by a second party over a hash chain alone, because whoever holds a file can rebuild its chain
  after an edit; the cost is that protection depends on someone else keeping the receipts.
- Chose hashing in the browser over a hosted checking service, because reviewers should not have to upload
  confidential files; the cost is that large files are limited by the reviewer's device.
- Chose to report a signing key that arrived inside the ZIP as "not confirmed" over trusting it automatically,
  because a key that travels with the files proves only that they match each other; the cost is an extra
  confirmation step before anything reads Verified.

More are in [DECISIONS.md](handbook/DECISIONS.md).

## Limits

- A match proves the bytes are the sealed bytes, not when or how they were produced. A difference is not proof of
  tampering: an export or re-save also changes bytes.
- The PX4 converter seals selected decoded ULog records, sorted by timestamp, after the log was downloaded; it does not preserve or authenticate every byte of the original .ulg file, or anything that happened before sealing. (ULog is PX4's log format: [PX4 ULog specification](https://docs.px4.io/main/en/dev_log/ulog_file_format).)
- Keeping receipts with a separate witness is an operational assumption: the CLI writes receipts to a local file, and the protection holds only if someone other than the log's holder keeps a copy.
- The tests use one real PX4 flight log (a public pyulog fixture); the browser examples are a synthetic 800-record flight and 2,422 records selected from that PX4 log, with no position or GPS topics.
- HashWing is a narrow, documented workflow to support experiments. It is not proof of safe flight or of an accident's cause, and it is not a reproduction of RVFuzzer or PGFuzz. No user or field validation has been done.

## What I would build next and what I would measure first

Next, I would run the [HW-TRIAL-001 handoff trial](docs/trial/hw-trial-001/README.md) with real operators and
reviewers, then add receipts that name their log, so a receipt cannot be presented for a different file. First I
would measure whether a reviewer, without coaching, identifies all three file states and asks for the right exact
copy, and how long each side takes compared with their current handoff.

## How this was built

Built by Anirudh Yadav Boosa with AI assistance (Claude) for design review and code. Guides, tests, benchmarks and
the security review are in the [handbook](handbook/README.md); see also [SECURITY.md](SECURITY.md) and
[CHANGELOG.md](CHANGELOG.md).

## License

MIT ([LICENSE](LICENSE)); fonts and sample data: [third-party material](handbook/third-party.md).
