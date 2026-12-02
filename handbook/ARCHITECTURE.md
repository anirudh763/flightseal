---
name: HashWing / FlightSeal system
type: architecture-spine
purpose: build-substrate
altitude: initiative
paradigm: local-first functional core (one native engine, several thin shells), ports-and-adapters at every network edge
scope: the whole repository as built at 09d6766; the AWS receipt registry keeps its own spine
status: final
created: '2026-12-02'
updated: '2026-12-02'
sources: [README.md, AGENTS.md, handbook/DECISIONS.md, handbook/DESIGN.md, handbook/architecture-readiness.md, the code cited below]
---

# Architecture spine

This is the short contract that keeps separately built parts of HashWing consistent. It was derived from the code
at `09d6766` (brownfield). Measured numbers, deployment notes and the history of each layer are in
[architecture and readiness](architecture-readiness.md); the reasons behind each call are in
[DECISIONS.md](DECISIONS.md). The optional AWS receipt registry has its own binding spine,
[architecture-hashwing-aws.md](../_bmad-output/initiative-hashwing-aws/architecture-hashwing-aws/architecture-hashwing-aws.md);
its decisions are cited here as `aws:AD-n` and are not renumbered.

## Paradigm

**Local-first functional core.** One C++17/OpenSSL engine (`src/`) defines the file format, the hash chain and
receipts, and gives the flight-log verdicts. Proof ZIPs and sealed file lists are checked by a JavaScript path
instead (see AD-1). The engine runs natively as the `fseal` CLI and, compiled to WebAssembly (`wasm/bridge.cpp`), inside a
disposable browser worker. Every other part is a shell around that core: the React console (`newweb/`, built into
`docs/console/`), the static root redirect (`docs/`), the optional HTTP adapter (`tools/http_server.py`) and the
optional receipt registry (`registry/`, `infra/`). Independent readers (`tools/fseal_py.py`, `docs/verifier.js`)
exist to disagree with the core. Files are hashed where they are. In the public build no server sees evidence; the
optional HTTP adapter receives saved files only when someone runs it and saves to it (AD-2).

## Boundaries, data flow and trust

```mermaid
flowchart LR
  subgraph Device["Operator or reviewer device (trusted for its own files)"]
    CLI["fseal CLI<br/>src/ C++ + OpenSSL"]
    subgraph Browser["Browser tab, CSP connect-src 'self'"]
      UI["React console<br/>newweb/src -> docs/console"]
      W["Wasm worker<br/>wasm/bridge.cpp + docs/wasm"]
      JS["JS readers<br/>docs/verifier.js, docs/manifest.mjs"]
      LS[("localStorage / IndexedDB / OPFS<br/>trusted keys, jobs, outbox, temp output")]
    end
    F[("Original files, .fseal, proof ZIP, receipts")]
  end
  subgraph Static["Static hosts: Vercel, GitHub Pages; Amplify package prepared"]
    S["HTML, JS, Wasm, samples, sw.js"]
  end
  subgraph Optional["Optional, off in the public build"]
    H["HTTP adapter + SQLite<br/>tools/http_server.py"]
    R["Receipt registry<br/>registry/ on AWS, not deployed"]
  end
  Witness["Independent witness<br/>keeps receipts + trusted key"]
  S -->|code only| UI
  F -->|bytes read locally| W
  UI <-->|postMessage| W
  UI --> JS
  W --> LS
  UI --> LS
  CLI --> F
  UI -->|download| F
  F -->|operator's own channel| Witness
  UI -.->|saved results and source files, same origin| H
  UI -.->|receipt v1 commitment only, flag| R
```

| Boundary | Crosses it | Never crosses it |
| --- | --- | --- |
| Native core to Wasm | the same C++ source through C exports (`wasm/bridge.cpp:70`, `fseal_verify` at `wasm/bridge.cpp:94`) | nothing else; but the proof-ZIP check is a separate JS chain scan with WebCrypto Ed25519 (`docs/manifest.mjs:84`), not this bridge |
| Console to worker | file handles and size-capped jobs (`docs/wasm/client.mjs:6`-`9`, worker at `docs/wasm/client.mjs:17`, hashing worker at `docs/wasm/client.mjs:73`) | work on the main thread past those caps |
| Browser to static host | GET of code and samples; CSP `connect-src 'self'` (`vercel.json:23`) | file bytes, keys, verdicts, analytics |
| Browser to HTTP adapter (optional, not in the public build) | explicitly saved results and their source files, up to 32 MiB each (`newweb/src/main.jsx:1802`, upload at `newweb/src/server-workspace.js:79`), exact-Origin checked (`tools/persistence.py:499`) | private keys, reconnect uploads |
| Browser to registry (optional, build flag) | receipt v1 line plus ID token (`registry/registry/app.py:1`, stored item at `registry/registry/app.py:361`) | logs, files, names, manifests, GPS |
| Storage | trusted keys in `localStorage` (`newweb/src/trusted-keys.mjs:174`), outbox in IndexedDB (`newweb/src/outbox.mjs:217`), large output in OPFS | anything server-side in the public build |

**Data flow.** Seal: files are read in the worker, hashed, written as FLTSEAL1 records or a signed manifest, and
downloaded as a `.fseal` or a `hashwing-proof-v2` ZIP (`newweb/src/support-case.mjs:6`). Hand-over: the operator
sends the ZIP, the originals and the receipt by their own channel. Verify, flight log: the reviewer's browser runs the
native check in the worker and cross-checks it with the JS reader. Verify, proof ZIP or sealed list: the browser hashes
the originals in the hashing worker and checks the list's chain and signature in JS (`newweb/src/main.jsx:2909`,
`docs/manifest.mjs:84`), with no native call. Both then apply the reviewer's own trust list.

**Trust boundaries.** (1) The device that holds a file is trusted only for that file's bytes, not for its history.
(2) A key that arrives with the files is data, not identity; only a key the reviewer confirmed is trusted.
(3) The static host is trusted to serve code, never to see evidence. (4) Optional servers are witnesses of
commitments, never judges of a verdict (`aws:AD-14`).

## Invariants

### AD-1 — One format, changed in every reader together [ADOPTED]
- **Binds:** `src/`, `wasm/`, `newweb/`, `docs/verifier.js`, `docs/manifest.mjs`, `tools/fseal_py.py`
- **Prevents:** a browser, CLI or Python path reaching a different verdict for the same bytes.
- **Rule:** FLTSEAL1 (`src/fseal.h:34`-`36`) and receipt v1 (`"fseal-receipt v1"`, `src/fseal.cpp:281`) change only
  through the C++ core and every reader together (C++, Python, `docs/verifier.js`, `docs/manifest.mjs`). For flight
  logs the console calls the Wasm build of the core (`newweb/src/main.jsx:7`); the JS reader is a cross-check, and any disagreement it checks is an error, never a
  choice of the nicer answer (`newweb/src/main.jsx:669`, `newweb/src/main.jsx:680`; the verdict comparison runs only
  when the engine checked signatures). Proof ZIPs and sealed lists are verified only by `docs/manifest.mjs`
  (`newweb/src/main.jsx:2909`); whether they also need a native cross-check is an open item. UI-only work never touches the format,
  the core or `docs/verifier.js` verdicts.

### AD-2 — Evidence bytes never leave the device unless the user saves to their own server [ADOPTED]
- **Binds:** console, workers, static hosting, the registry; the HTTP adapter under the carve-out below
- **Prevents:** a convenience feature that uploads files, keys or names, and a host that could see them.
- **Rule:** hashing and checking run in the user's browser or CLI. On Vercel the console ships with CSP
  `connect-src 'self'` (`vercel.json:23`); the HTTP adapter sets its own, narrower header
  (`tools/http_server.py:43`), and the console's `<meta>` CSP is the floor on every host; the cloud-sync provider stays unconfigured unless built with its env
  (`newweb/src/main.jsx:41`); the registry UI exists only when built with an HTTPS `VITE_REGISTRY_URL`
  (`newweb/vite.config.js:12`, `newweb/vite.config.js:19`). No telemetry carries keys, payloads or paths.
  **Carve-out:** the optional HTTP adapter (`tools/http_server.py`, self-hosted, off in the public build) does receive
  evidence bytes when the user saves: the console registers `source.fseal` and receipts as artifacts
  (`newweb/src/main.jsx:1802`) and uploads each, up to 32 MiB, to `/api/artifacts` (`newweb/src/server-workspace.js:79`).
  Any new upload path needs the same explicit save and must stay off the public build.

### AD-3 — A receipt exists only for bytes on disk [ADOPTED]
- **Binds:** `fseal append`, Wasm sealing, any future live sealer
- **Prevents:** a signed receipt covering records a crash then loses.
- **Rule:** sign only after `Writer::sync()` returns (`src/fseal.cpp:261`, ordering at `src/main.cpp:100`-`103`).
  This makes the bytes durable for the native CLI only. Wasm sealing runs on MEMFS, where fsync is not durable
  (`wasm/README.md:48`); there the guarantee is only that the receipt covers bytes the worker wrote, and the user's
  download is the durable copy.
  Recovery trims only a torn final record and reports anything else as evidence (`src/fseal.h:56`-`58`).

### AD-4 — Verdicts are strict and only ever lowered [ADOPTED]
- **Binds:** CLI exit codes, `docs/verifier.js`, console result screens, registry overlay
- **Prevents:** a forged receipt making an honest log look tampered, or any extra signal promoting a result.
- **Rule:** a receipt not validly signed by the trusted key gives UNVERIFIED, not TAMPERED
  (`docs/verifier.js:508`). These four words are chain verdicts; the console's case result is a separate layer on
  top of them. Its "Verified" needs a valid signature, every required file matching, full coverage and an
  independently confirmed, uncompromised key; anything else reads Incomplete, Files differ or signer unconfirmed.
  Registry or share-link data can only lower a result (`aws:AD-22`).

### AD-5 — Keys that travel with files are not trusted [ADOPTED]
- **Binds:** Verify, Trust, proof bundles, samples
- **Prevents:** "Verified" from a key the sender chose.
- **Rule:** trust comes only from the reviewer's own pins, which need an explicit confirmation
  (enforced at `newweb/src/trusted-keys.mjs:140` and `newweb/src/trusted-keys.mjs:154`, lookup at
  `newweb/src/trusted-keys.mjs:174`). Samples are never pre-trusted.
  Weak Ed25519 keys are refused before any signature check (`src/fseal.cpp:340`, `docs/verifier.js:399`,
  `registry/registry/ed25519.py:88`). The Python tools check chains only and send every signature check to
  `fseal verify` (`tools/manifest.py:131`, `tools/raw_file.py:5`); a Python signature check, if one is ever added,
  must refuse the same keys.

### AD-6 — Engine jobs are bounded; every browser job is disposable [ADOPTED]
- **Binds:** `docs/wasm/client.mjs`, workers, OPFS output
- **Prevents:** a large or hostile file freezing the tab or leaving stale output.
- **Rule:** each engine operation (verify, seal, import) has a byte cap (`docs/wasm/client.mjs:6`-`9`), runs in a
  fresh worker and has a five-minute deadline (`docs/wasm/client.mjs:39`). Whole-file hashing for large-file lists
  has neither, by design: it keeps one chunk in memory at a time (`docs/wasm/client.mjs:67`), so it must stay cancellable;
  stale positive results clear when inputs change; temporary output is recovered or cleared on the next visit.

### AD-7 — The static host serves `docs/` as built; generated assets are rebuilt, not edited [ADOPTED]
- **Binds:** `docs/console/`, `vercel.json`, GitHub Pages, `amplify.yml`
- **Prevents:** a hand-edited bundle drifting from `newweb/src`, and hosts that disagree on paths or headers.
- **Rule:** `docs/` is the deploy root (`vercel.json:6`; Amplify copies it under `/flightseal/` with
  `tools/package_static.py:13`). The console is served at `/flightseal/console/` (`newweb/vite.config.js:37`), and
  every host must keep that path. `docs/console` changes only through the rebuild command in
  [AGENTS.md](../AGENTS.md), and CI enforces it: the `wasm-console` job rebuilds the console and fails if it differs
  from the committed `docs/console` (`.github/workflows/ci.yml:139`), and any change to cached files bumps the service-worker `VERSION` (`docs/sw.js:4`). Product routes are hash routes parsed by `newweb/src/routes.mjs:1`; old links are mapped
  there and by `docs/redirect.mjs:1`, never by a second UI. Path routes (`/verify`, `/overview`) exist only on the
  local HTTP adapter (`tools/http_server.py:23`).

### AD-8 — Copy states only what was measured or checked [ADOPTED]
- **Binds:** README, handbook, every UI string
- **Prevents:** marketing filler, invented numbers, and claims a check cannot support.
- **Rule:** follow the owner UI copy rule in [AGENTS.md](../AGENTS.md): concise domain labels, no taglines, every number
  evidenced in the repo, limits stated next to results. Automated axe runs are not a screen-reader study.

### AD-9 — Live routes are smoke-tested after each deploy [PROPOSED]
- **Binds:** Vercel production, GitHub Pages, CI
- **Prevents:** a broken deploy, a missing asset or a header regression that local gates cannot see.
- **Rule:** a live smoke test (modelled on mavframe's `tests/web/smoke_live.mjs`) opens the console at 390 and
  1440 px, runs Try a sample, checks hashed-asset and Wasm MIME types, the CSP header and that the served asset
  names match `docs/console/index.html`, and that after the service worker takes control the console and the sample
  load offline. It is not a local gate; it runs against a URL.

## Conventions

| Concern | Convention |
| --- | --- |
| Names | HashWing is the product; FlightSeal is the repo, CLI and format. Sidebar: Seal, Verify, Trust, Flight-log tools (decision 25). |
| Formats | Little-endian integers, SHA-256 hex in lowercase, Ed25519 raw 32-byte keys as 64 hex digits, ISO 8601 times labelled with their clock. |
| State | Results live in the tab; persistent browser state is per-origin and named in the UI as "this browser only". |
| Errors | Say what failed and the next step; never a stack trace; verdict words are fixed (INTACT, INCOMPLETE, UNVERIFIED, TAMPERED). |

## Open items

- **Hosts disagree on headers now.** Vercel (README, `homepageUrl`) and GitHub Pages (still built from `main /docs`)
  serve the same files; Pages sends no CSP header, and Amplify's `customHttp.yml` differs from `vercel.json` again.
  Pick one canonical host before the next public link is shared ([audit F-01](AUDIT.md)).
- **Native cross-check for proof-ZIP and sealed-list verification.** These verdicts come only from `docs/manifest.mjs`;
  decide whether the Wasm core should confirm them as it does for flight logs.
- **Browser storage can be evicted.** Nothing calls `navigator.storage.persist()`, so a browser such as Safari can
  clear the offline cache, trusted keys and the outbox after a period without use
  ([storage for the web](https://web.dev/articles/storage-for-the-web)).

## Deferred

- **Receipts naming their log.** Needs a format change (a log ID in the header and receipt); deferred until a
  version bump is justified (DECISIONS, known limitation).
- **Deploying the registry or the HTTP adapter.** Owner keeps both off the public build until a dedicated origin and
  production auth exist; their contracts are `aws:AD-1`..`aws:AD-24` and [server workspaces](SERVER_WORKSPACES.md).
- **Dark theme.** The console is light-only (`newweb/src/style.css:889`) by owner standard; a dark palette is not decided.
- **Trusted timestamps.** Receipt v1 carries no signed time; RFC 3161 or similar is not chosen.
