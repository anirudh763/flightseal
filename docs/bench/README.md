# Benchmark evidence

Each folder holds one benchmark run. The runs are kept separate: numbers from different machines, filesystems
or durability settings are not comparable, and none of them is a capacity or power-loss guarantee.

## 2026-11-28 — GitHub-hosted Linux runner (current)

Folder: [2026-11-28-linux-ci-80ab5ff/](2026-11-28-linux-ci-80ab5ff/)

- Produced by [`scripts/bench_report.sh`](../../scripts/bench_report.sh) in
  [`.github/workflows/bench.yml`](../../.github/workflows/bench.yml),
  [run 46181484509](https://github.com/anirudh763/flightseal/actions/runs/46181484509), artifact
  `bench-80ab5ffd9d696784d1fa7e1dfe1be598273b92af` (id 15278057143, digest
  `sha256:db0809cb23c91f408543283ca8d035a0aa91c4411b248d3f9e48d2983ea45ccf`). The files here are that artifact,
  downloaded and committed unchanged. Hosted artifacts expire; this copy is the durable record.
- Tested commit `80ab5ffd9d696784d1fa7e1dfe1be598273b92af` (the PR head, not a merge commit), Release build,
  GCC 15.2.0, `-O3 -DNDEBUG`; exact compile command in `environment.txt`.
- Input: public PX4 `sample.ulg` from PX4/pyulog at a pinned commit, SHA-256
  `81952e6059bc095717e7911c010e07f85749d6b04d332a5ffc51575a3fd0a558`, converted by `tools/ulog_to_records.py`
  (pyulog 1.3.0) into 64,542 records; see `provenance.txt`.
- Environment: AMD EPYC 9V45, 4 online cores, Ubuntu 26.04.1, Linux 7.0.0-1020-azure, ext4.
- Five trials, each in a fresh `mktemp -d` directory. `fseal-bench … 1` gives one measurement per trial; raw values
  and medians are in `summary.json`, the median table in `summary.md`, every command in `commands.txt`.

**Durability caveat.** The runner's ext4 filesystem was mounted with
`nobarrier,journal_async_commit,data=writeback` (`trial-*/filesystem.txt`). With `nobarrier`, `fsync` does not ask
the device to flush its write cache, so the "every record" rows measure the cost of the system calls on this VM,
not durable writes. This is a performance measurement only. It does not show that any record survives power loss.

**Variation.** Append throughput on the shared runner varied between trials by up to about 40% from the median
(FlightSeal at 1000-record batches: 331,375 to 514,447 records/s, median 363,732; SQLite: 125,677 to 266,552,
median 214,682). Read the medians as rough figures, not precise ratios.

## First published 2026-11-10 — one cloud VM (historical)

The table that the README showed from 2026-11-10 (commit 540236c) until this run was measured with `fseal-bench records.tsv <dir> 5` on the same
64,542-record PX4 conversion, on an Intel Xeon @ 2.10 GHz, 2 vCPUs, ext4 on a cloud VM disk, SQLite 3.45.1. Its raw
output, commit, compiler, mount options and measurement date were not committed, so it cannot be reproduced or checked from this
repository. It is kept in [handbook/results.md](../../handbook/results.md) only as a labelled historical figure.
