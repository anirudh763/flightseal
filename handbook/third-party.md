# Third-party material

Moved from the README's License section on 2026-11-28.

MIT. The verifier page uses the Atkinson Hyperlegible font (Braille Institute), under the SIL Open Font License 1.1
([docs/OFL-atkinson-hyperlegible.txt](../docs/OFL-atkinson-hyperlegible.txt)). The PX4 sample flight log used by the tests and the demo is downloaded at run time from
[PX4/pyulog](https://github.com/PX4/pyulog) (BSD-3-Clause), pinned by commit and SHA-256. The verifier's PX4
examples (`docs/samples/px4-*`) are 2,422 records selected from it and sealed; pyulog's licence is in
[docs/samples/LICENSE-pyulog.txt](../docs/samples/LICENSE-pyulog.txt). The sealed selection has no position or GPS
topics or fields (checked by tests/test_web_samples.py).
