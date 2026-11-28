# Tests

Moved from the README on 2026-11-28.

## Tests

- **C++** ([tests/test_fseal.cpp](../tests/test_fseal.cpp)), built with AddressSanitizer and UBSan in CI: a flipped bit,
  an edit with a recomputed checksum, a deleted, reordered or duplicated record, a torn final record at every byte
  offset, corruption in the middle (never truncated), a wrong key, an altered receipt, records deleted from the end,
  a full rewrite, and **kill -9 at 25 random moments** with no acknowledged record lost. The kill test was checked
  against a deliberately broken `sync()`: it failed all 25 rounds.
- **Python** ([tests/test_tools.py](../tests/test_tools.py)): an independent reader written from the format description
  ([tools/fseal_py.py](../tools/fseal_py.py), no shared code) must agree with the CLI on 7 attacks; the real PX4 flight
  is sealed and an altitude edit is found at the right record. `append` must refuse a receipts path it cannot open
  (before sealing anything) and fail when a receipt cannot be written (`/dev/full`).
- **JavaScript** ([tests/web/verifier.test.mjs](../tests/web/verifier.test.mjs), 101 tests): the browser verifier must
  print exactly the same report as `fseal verify` and find the same first problem, record, byte and head as the
  Python reader. The cases are the 7 attacks with and without receipts, a full rewrite, a deleted tail, receipts
  from another key, an altered signature and count, edits at the edges of the verifier's 256-record hashing batches,
  13 hostile files, 9 malformed receipt files, the shipped samples and the real PX4 flight (skipped, with a
  message, until `python3 tools/fetch_sample.py tests/.data` has downloaded it). Unsigned and forged receipts are
  checked with Ed25519 switched off: they must never yield INTACT, and a mismatch must not be called tampering.
  Deliberate bugs in the verifier (skipping the CRC, sequence, key or truncation check, or the link check at the
  start of each hashing batch) each make tests fail. These checks compare three readers with each other, so they
  cannot catch a mistake that all of them share, such as a misreading of the format description itself.
- **Release** ([tests/test_release.py](../tests/test_release.py) and ctest): `--help` and `--version` exit 0 on stdout;
  the version in `src/fseal.h`, CMakeLists.txt, `fseal --version` and the top CHANGELOG entry match; an `fseal`
  installed with `cmake --install` verifies the samples exactly as the build tree does; the release workflow runs
  only on `v*` tags, pins every action to a commit SHA and gives write access to its publishing job only. CI runs the
  release build and the clean-container check ([`tools/release_build.sh`](../tools/release_build.sh)) on every push.
- **Copy** ([tests/web/copy.test.mjs](../tests/web/copy.test.mjs)): fails if the limits in [tests/web/limits.json](../tests/web/limits.json) are removed from
  the README or from the verifier page.
- **Browser** ([tests/web/e2e.mjs](../tests/web/e2e.mjs), Playwright, 45 checks): every sample, including the two
  real PX4 examples, shows the same broken record or receipt and the same text report as the CLI; hostile, empty and torn files, a forged signature, an empty receipts file, a
  network failure, no Ed25519, no Web Workers and JavaScript turned off each give the right result; after one visit
  the page reloads with the network off and still verifies a sample; Cancel during the receipt checks stops them and
  shows no verdict; keyboard-only use works; a 1,000,000-record log has
  no task over 200 ms and Cancel answers within 200 ms; no horizontal scroll at 375 and 320 px or at 200% text. The
  page passes automated axe-core checks with 0 violations in light and dark themes, at 1280 and 375 px wide. A manual screen-reader check
  has not been done.
- **Screens** ([tests/web/routes.mjs](../tests/web/routes.mjs), Playwright, 24 checks): each route sets the title,
  marks its nav item and moves focus to its heading; Back and Forward restore the screen, the selected record and
  form text; deep links and old `?sample=` links load directly; unknown routes show Not found; the Menu sheet keeps
  focus inside and Escape returns focus to the Menu button; no page scrolls sideways at 320, 768 or 1440 px; light
  is the default under an OS dark preference; axe-core reports 0 violations on every screen, light and dark, at
  1280 and 320 px.
