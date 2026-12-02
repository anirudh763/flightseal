# Operator guide: seal, check, install and the CLI

Moved from the README on 2026-11-28.

## Seal: seal a flight log and hand over the receipt

The workspace's first screen, **Seal** (`#/app/protect`, or **Seal a flight log** on the landing page), does
the whole job for two people. Nothing is uploaded.

1. **Pilot or operator:** after downloading a flight, choose the log file (any type up to 45 MiB: PX4 `.ulg`,
   ArduPilot `.bin`, a DJI flight record, CSV) and press **Seal this log**. The exact bytes are sealed into
   `<name>.fseal`, checked, and a short receipt message is shown. With a signing key loaded under Settings (held in that
   tab only), every flight carries the same public key; otherwise a key is made for that file and discarded.
2. **Send that message to someone else right away** (your company, client or insurer) with Copy, Email or Download.
3. **Whoever kept the message** later receives the `.fseal` file, pastes the message (email quoting and line
   wrapping are fine) and presses **Check this log**. If it is intact, they can download the exact original file.

From the command line:

```
python3 tools/raw_file.py encode flight.ulg | build/fseal append flight.fseal --key drone.pem --receipts flight.receipts --every 1000000
build/fseal verify flight.fseal --receipts flight.receipts --pubkey <public key>
python3 tools/raw_file.py extract flight.fseal restored.ulg
```

This proves the file is unchanged *since sealing*, not what happened before, and only if the receipt really went to
someone else at sealing time. Whole-file sealing uses ordinary `FLTSEAL1` records (a manifest line, then base64
chunks; [docs/rawfile.js](../docs/rawfile.js)), so every existing verifier checks it. Tested on the public PX4 sample
flight and, in Node, on a 45 MiB file through the native bridge; in headless Chrome on one Mac a 45 MiB file sealed
in about 15 s and checked and restored in about 2 s (a one-off local timing; its raw output is not committed). No pilot or insurer has used it yet.

## See it work

Output from [`tools/demo.sh`](../tools/demo.sh) on a public PX4 flight log (69 s of flight, 64,542 logged samples), with
paths and the key shortened and a few lines trimmed:

```
$ fseal append flight.fseal --key drone.pem --receipts flight.receipts --every 5000
sealed 64542 records (log now has 64542), issued 13 receipt(s) to flight.receipts

$ fseal verify flight.fseal --receipts flight.receipts --pubkey eed39ebf…681397
  records      64542 intact
  receipts     13 of 13 match; 0 record(s) after the last receipt are not covered
RESULT: INTACT

# Attack 1: lower one altitude reading by 10 m and recompute that record's checksum
$ fseal verify edited.fseal
  first problem  record 33843, byte 13382731: hash-chain break (a record's contents changed after sealing) [bad-link]
RESULT: TAMPERED

# Attack 2: the file's holder makes the same edit and recomputes every link after it
$ fseal verify rewritten.fseal                      # the hash chain alone cannot tell
RESULT: INTACT
$ fseal verify rewritten.fseal --receipts flight.receipts --pubkey eed39ebf…681397
  receipt 7 (count 35000): log does not match this receipt: it was rewritten after the receipt was issued, or these receipts belong to another log sealed with the same key
RESULT: TAMPERED

# Attack 3: delete the last 2000 records (the end of the flight)
$ fseal verify short.fseal --receipts flight.receipts --pubkey eed39ebf…681397
  receipt 13 (count 64542): log is shorter than the receipt: records were removed from the end, or these receipts belong to another log sealed with the same key
RESULT: TAMPERED
```

Attack 2 is the reason receipts exist: whoever holds the file can always rebuild a self-consistent chain. What they
cannot change is the receipts someone else already holds.

## Interactive security console

**[Open the sandbox](https://flightseal.vercel.app/flightseal/console/)** to check an included 800-record synthetic
log immediately. Change a copy with a payload byte flip, middle-record deletion, or tail truncation; inspect the
first failure and its record, then download a text or JSON summary. No account or upload is needed.

![HashWing showing a detected hash-chain break and local mutation and sealing controls](../docs/screenshots/console-1440.png)

The React/Tailwind console calls the same C++/OpenSSL core compiled to WebAssembly. It also checks its record index
against the existing independent JavaScript reader. Verify, Records, Receipts, Video and Trust have separate
addresses. The optional full PX4 example contains **64,542 converted records and 13 receipts** and downloads
28.9 MiB only when requested; [provenance](../docs/samples/px4-full-provenance.json) records its source and transforms.
The bundled key verifies this demo artifact, not the original flight identity or events before sealing.

Browser sealing accepts raw PX4 `.ulg` or `timestamp_us<TAB>payload` text and returns a new log, receipts and public
key. Raw import preserves every source byte and a SHA-256 source digest in signed, bounded chunk records. Supported
PX4 position/battery fields feed a limited telemetry view; the synthetic telemetry sample is labelled separately.
Its private key is ephemeral and is discarded with the worker. Downloading receipts after sealing is not an
independent witness or a durable signing deployment. Raw import is bounded to 1 GiB and uses temporary local OPFS
storage where supported; verification allows 1,025 MiB for envelope overhead. Quota, browser and timeout limits
still apply. See [measured limits and trust boundaries](../wasm/README.md).

With Docker installed, build and run the native, Python, JavaScript/Wasm, frontend-build and static-package checks:

```sh
./scripts/check_docker.sh
```

For the console locally (Node 24 and Python 3; no AWS account):

```sh
npm --prefix newweb ci
npm --prefix newweb run build
npm --prefix newweb run preview
```

Open `http://127.0.0.1:4173/flightseal/console/`. Browser regression tests are `npm --prefix newweb run test:browser`
after installing Playwright Chromium. The root URL and compatible old sample/record links redirect into this
single console; the independent JavaScript reader remains a test oracle.

Local [FFmpeg video tools](../tools/video/README.md) inspect actual codecs and convert a bounded local video to a new
H.264/AAC MP4. The browser Video screen checks playback metadata, aligns a selected record with a manual offset, and warns when it cannot identify or play a codec;
it does not upload or convert media. The [AVFoundation helper](../native/README-video.md) was compiled and its local-URL
guards exercised on macOS; there is no Xcode/iOS app target in this repository.

[Architecture](ARCHITECTURE.md), [decisions](DECISIONS.md), [failure modes](FAILURE_MODES.md),
[runbook](RUNBOOK.md), and [FinOps/pricing hypotheses](FINOPS_AND_PRICING.md) separate implemented behavior from
possible cloud services. Amplify manifests prepare static artifacts; no AWS deployment, paid plan, analytics
collection, or email waitlist is active.

## Check a log in your browser

**[Open HashWing](https://flightseal.vercel.app/flightseal/)**: choose a sealed log and optionally its receipts and
an independently trusted public key. The canonical light console runs the C++/OpenSSL verifier locally in a worker;
files are not uploaded unless you choose Save in self-hosted server mode. Seal, Verify and Trust are the sidebar; Flight-log samples, Inspect MAVLink and Benchmarks are under Flight-log tools; Records and Receipts are tabs of a Verify result; each has an address.
After a successful online visit, the console and small examples can reload offline. The full PX4 download is opt-in.

The 800-record example is synthetic. The 2,422-record and 64,542-record examples are selected/converted public PX4
records, with documented provenance. The separate telemetry demo is synthetic ULog, not a physical flight. Records
and receipt details use bounded indexed reads; text, JSON and PDF reports contain actual verification results.
The PDF is an integrity summary, not a legal certificate or trusted timestamp.

Chain consistency, trusted receipt coverage and an uncovered suffix are separate conclusions. A hash chain locates
the first broken link, not every altered record. A receipt mismatch narrows an edit to an interval but does not
identify every changed byte. Without trusted independent receipts, a complete rewrite or removal of whole tail
records can remain undetectable. Missing or untrusted keys never become a successful receipt-authentication claim.

## Install

Build and install `fseal` (needs CMake, a C++17 compiler and OpenSSL):

```
sudo apt-get install cmake g++ libssl-dev
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j
cmake --install build --prefix ~/.local          # installs ~/.local/bin/fseal
fseal --version                                  # fseal 0.1.0; fseal --help lists the commands
```

Each tagged version (`v*`) also gets a Linux x86_64 binary and its SHA-256 file on the Releases page, built and
checked in a clean `ubuntu:24.04` container by [`.github/workflows/release.yml`](../.github/workflows/release.yml). The
binary is dynamically linked and needs OpenSSL 3 (`libssl3t64` on Ubuntu 24.04). Changes are listed in
[CHANGELOG.md](../CHANGELOG.md).

## Quick start

```
sudo apt-get install cmake g++ libssl-dev libsqlite3-dev
pip install pyulog pytest pyyaml
cmake -S . -B build && cmake --build build -j
ctest --test-dir build && python -m pytest -q    # C++ and Python tests
tools/demo.sh                                    # the demo in See it work
node --test tests/web/verifier.test.mjs          # browser verifier against the CLI and the Python reader (Node 22)
(cd tests/web && npm ci && npx playwright install chromium) && node tests/web/e2e.mjs   # the page itself
node tests/web/routes.mjs                         # the screens: routes, focus, Menu, Back/Forward, theme, axe
```

Seal your own PX4 log:

```
build/fseal keygen drone.pem          # keep drone.pem secret; give the printed public key to investigators
python3 tools/ulog_to_records.py flight.ulg | build/fseal append flight.fseal --key drone.pem --receipts flight.receipts
build/fseal verify flight.fseal --receipts flight.receipts --pubkey <public key>
```

`fseal append` reads `timestamp_us<TAB>payload` lines, so any telemetry source can feed it.

Unknown options are rejected, `--receipts` and `--pubkey` go together, and a receipts file with no receipts is an
error, so a typo can never skip the receipts check. `fseal verify` exit status: 0 intact, 1 tampered or incomplete,
2 usage or I/O error, 3 unverified (receipts not
validly signed by the key you trust, so they prove nothing either way).
