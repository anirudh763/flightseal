# HashWing

HashWing lets a drone operator seal a flight log so that whoever receives it, such as an insurer or investigator,
can check in their own browser that no record was edited, deleted or reordered since sealing. HashWing is the
product; FlightSeal is this repository, its `fseal` command-line tool (CLI) and its file format.

![ci](https://github.com/anirudh763/flightseal/actions/workflows/ci.yml/badge.svg)

**Demo:** [flightseal.vercel.app](https://flightseal.vercel.app)

![HashWing console at 1440 px wide, offering Seal files, Verify files and Try a sample](docs/assets/hashwing-console-1440.png)

<a id="quick-start"></a>

## Try it

With Node.js 24:

```sh
node tests/web/serve.mjs 4173 /flightseal
```

Open `http://127.0.0.1:4173/flightseal/console/` and press **Try a sample**: a synthetic support case
([HW-TRIAL-001](docs/trial/hw-trial-001/README.md)) is checked against the files a reviewer received. It reads Files
differ: one of three expected files delivered and matching, one copy changed, and the signer not yet trusted. The
synthetic 800-record flight log is under **More tools → Samples**, where **Simulate Tampering** makes it read
Tampered and names the first changed record. CLI steps: [operator guide](handbook/operator-guide.md#quick-start).

## What it does

- Seals a log, or fingerprints of large files, on your own device.
- Issues receipts: short signed lines someone else keeps, so the log's holder cannot quietly rewrite it.
- Checks a log against its receipts and names the first record or receipt that fails.
- Packs a proof bundle for a support case and checks it locally.

## How it works

Each record holds a SHA-256 hash (a data fingerprint) covering itself and every earlier record, so an edit breaks
the chain there. A receipt is an Ed25519 signature (only the key's owner can make one) over the record count and
latest hash. The browser runs the same C++ checker, compiled to WebAssembly (code browsers run at near-native speed). See [architecture](handbook/ARCHITECTURE.md)
and [format](handbook/how-it-works.md).

## Evidence

- [363,732 records/s](docs/bench/2026-11-28-linux-ci-80ab5ff/summary.md) sealed, synced every 1,000 records
  (median of 5 runs on a GitHub Linux runner; speed, not durability proof).
- [93 ms](docs/bench/2026-11-28-linux-ci-80ab5ff/summary.md) to verify a 64,542-record flight from PX4, an open-source drone autopilot.
- [25 forced kills](tests/test_fseal.cpp) (`kill -9`) mid-write, no acknowledged record lost.

The tests use one real PX4 flight log (a public pyulog fixture); the browser examples are a synthetic 800-record flight and 2,422 records selected from that PX4 log, with no position or GPS topics.

## Limits

- The PX4 converter seals selected decoded ULog records, sorted by timestamp, after the log was downloaded; it does not preserve or authenticate every byte of the original .ulg file, or anything that happened before sealing. (ULog is PX4's log format: [PX4 ULog specification](https://docs.px4.io/main/en/dev_log/ulog_file_format).)
- Keeping receipts with a separate witness is an operational assumption: the CLI writes receipts to a local file, and the protection holds only if someone other than the log's holder keeps a copy.
- HashWing is a narrow, documented workflow to support experiments. It is not proof of safe flight or of an accident's cause, and it is not a reproduction of RVFuzzer or PGFuzz. No user or field validation has been done.

## More

- [Handbook](handbook/README.md): guides, tests, benchmarks, security review and decisions.
- [Security policy](SECURITY.md), [contributing](CONTRIBUTING.md), [changelog](CHANGELOG.md).

## How this was built

Built by Anirudh Yadav Boosa with AI assistance (Claude) for design review and code. Every design decision is
written down in [DECISIONS.md](handbook/DECISIONS.md).

## License

MIT ([LICENSE](LICENSE)); fonts and sample data: [third-party material](handbook/third-party.md).
