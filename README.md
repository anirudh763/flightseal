# HashWing

HashWing lets a drone operator seal flight logs and case files on their own device, so that a reviewer, such as an
insurer or investigator, can check in their own browser which files are complete, unchanged and signed by a known key.
HashWing is the product; FlightSeal is this repository, its `fseal` command-line tool (CLI) and file format.

![ci](https://github.com/anirudh763/flightseal/actions/workflows/ci.yml/badge.svg)

**Live:** [flightseal.vercel.app](https://flightseal.vercel.app)

![HashWing console at 1440 px wide, offering Seal files, Verify files and Try a sample](docs/assets/hashwing-console-1440.png)

## The problem

After an unexpected landing or a damage claim, an operator sends flight logs and notes to a reviewer who was not
there, and who cannot tell a file written on the day from a later export, re-save or edit. When a copy differs,
nobody can say which file to ask for.

## The idea

Seal the files when they are produced, so the sender cannot quietly rewrite them later. A flight log becomes a
hash chain, with short signed receipts kept by someone else. A set of files becomes
a signed list of SHA-256 fingerprints in a proof ZIP.

## How it works

```mermaid
flowchart LR
  A["Operator seals on their device"] --> B["Proof ZIP and receipt"]
  A --> C["Original files"]
  B --> D["Operator's own channel"]
  C --> D
  D --> E["Reviewer verifies on their device"]
  E --> F["Case completeness"]
  E --> G["File integrity"]
  E --> H["Signer trust"]
  E --> I["Time source"]
```

1. The operator seals files on their device; nothing is uploaded.
2. The proof ZIP and originals travel by the operator's own channel.
3. The reviewer adds both on Verify; hashing runs in their browser.
4. Verify shows four separate rows. Case completeness (Completeness for a plain file list) says which expected
   files arrived; File integrity, which match their fingerprints; Signer trust, whether the reviewer confirmed the
   key through a channel they already know; Time source, where the times came from. The sender's device clock is
   the only time source, so the row reads `Seal: device clock`, adds `Flight end: operator reported` when entered,
   and always ends `No trusted timestamp`.

## Try it

1. **Packaged trial.** [HW-TRIAL-001](docs/trial/hw-trial-001/README.md) is a small synthetic case with operator
   and reviewer cards and a [trial link](https://flightseal.vercel.app/flightseal/console/#/app/verify?trial=hw-trial-001).
   Its discrepancy run reads Files differ: Incomplete, 1 of 3; 1 match, 1 differs; signer not confirmed;
   `Seal: device clock · No trusted timestamp` ([walkthrough](docs/demo/support-case-walkthrough.md)).
2. **Native quickstart.** With CMake, a C++17 compiler and OpenSSL:

   ```sh
   cmake -S . -B build && cmake --build build -j && ctest --test-dir build
   build/fseal keygen drone.pem
   ```

   To seal and verify your own PX4 log, see the [operator guide](handbook/operator-guide.md#quick-start).
3. **Benchmark.** The [commit-pinned run](docs/bench/2026-11-28-linux-ci-80ab5ff/summary.md) keeps its commands,
   environment and data provenance beside it.

## Evidence

- Native CLI, median of 5 trials on a 4-core GitHub Linux runner at commit 80ab5ff, not browser timings:
  [363,732 records/s](docs/bench/2026-11-28-linux-ci-80ab5ff/summary.md) sealed (speed, not durability), and
  [93.2 ms](docs/bench/2026-11-28-linux-ci-80ab5ff/summary.md) for `fseal verify` of a recorded 64,542-record PX4
  flight with its receipts and trusted key (PX4 is an open-source drone autopilot).
- [25 forced kills](tests/test_fseal.cpp) in the middle of writing, with no acknowledged record lost.

## Design decisions

- Receipts kept by a second party over a hash chain alone, because whoever holds a file can rebuild its chain
  after an edit; the cost is depending on someone else to keep the receipts.
- Hashing in the browser over a hosted service, so reviewers never upload confidential files; the cost is that
  large files are limited by the reviewer's device.
- A key that arrived inside the ZIP reads "not confirmed" rather than trusted, because it proves only that the
  files match each other; the cost is an extra confirmation step before anything reads Verified.

More are in [DECISIONS.md](handbook/DECISIONS.md).

## Limits

- A match proves the bytes are the sealed bytes, not when or how they were produced. A difference is not proof of
  tampering: an export or re-save also changes bytes.
- The PX4 converter seals selected decoded ULog records, sorted by timestamp, after the log was downloaded; it does not preserve or authenticate every byte of the original .ulg file, or anything that happened before sealing. (ULog is PX4's log format: [PX4 ULog specification](https://docs.px4.io/main/en/dev_log/ulog_file_format).)
- Keeping receipts with a separate witness is an operational assumption: the CLI writes receipts to a local file, and the protection holds only if someone other than the log's holder keeps a copy.
- The tests use one real PX4 flight log (a public pyulog fixture); the browser examples are a synthetic 800-record flight and 2,422 records selected from that PX4 log, with no position or GPS topics.
- HashWing is a narrow, documented workflow to support experiments. It is not proof of safe flight or of an accident's cause, and it is not a reproduction of RVFuzzer or PGFuzz. No user or field validation has been done.

## What I would build next and what I would measure first

Next, I would run the HW-TRIAL-001 trial with real operators and reviewers, then make receipts name their log.
First I would measure whether an uncoached reviewer identifies all three file states and asks for the right copy,
and how long each side takes compared with their current handoff.

## How this was built

Built by Anirudh Yadav Boosa with AI assistance (Claude) for design review and code. Guides, tests, benchmarks and
the security review are in the [handbook](handbook/README.md).

## License

MIT ([LICENSE](LICENSE)); fonts and sample data: [third-party material](handbook/third-party.md).
