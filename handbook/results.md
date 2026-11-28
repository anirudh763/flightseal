# Benchmark results

Moved from the README on 2026-11-28.

## Results

### Current: GitHub-hosted Linux runner, 2026-11-28

Evidence: [docs/bench/2026-11-28-linux-ci-80ab5ff/](../docs/bench/2026-11-28-linux-ci-80ab5ff/) (raw output of all five
trials, medians, commands, build flags, environment), produced by [`scripts/bench_report.sh`](../scripts/bench_report.sh)
in [bench run 46181484509](https://github.com/anirudh763/flightseal/actions/runs/46181484509) at commit `80ab5ff`.
Release build with GCC 15.2.0 (`-O3`); AMD EPYC 9V45, 4 cores, Ubuntu 26.04.1, Linux 7.0, ext4, SQLite 3.46.1. Input: the pinned
public PX4 sample converted to 64,542 records (mean payload 413 bytes). Median of 5 trials, each in a fresh directory.

| system | made durable every | records | records/s | MB/s of payload | file size |
|---|---|---|---|---|---|
| plain append log (CRC only, no tamper evidence) | 1,000 records | 64,542 | 525,967 | 217.4 | 27.7 MB |
| **FlightSeal** | 1,000 records | 64,542 | **363,732** | **150.4** | 30.3 MB |
| SQLite, WAL mode, `synchronous=FULL` | 1,000 records | 64,542 | 214,682 | 88.7 | 30.4 MB |
| plain append log | every record | 5,000 | 4,132 | 2.5 | 3.1 MB |
| **FlightSeal** | every record | 5,000 | **4,374** | **2.6** | 3.3 MB |
| SQLite, WAL mode, `synchronous=FULL` | every record | 5,000 | 7,707 | 4.6 | 3.6 MB |

- `fseal verify` of the whole sealed flight with its 65 receipts and the trusted key, end to end: **93 ms**.
  Scanning all records inside the benchmark: 87 ms. Recovering after a torn final record (scan, trim, `fsync`): 315 ms.
- The SQLite rows use the same records, the same process and the same commit points (every 1,000 records or every
  record), each made durable by that system's own mechanism. The calls differ: plain append and FlightSeal call `fsync`
  on a file that grows, while SQLite syncs its WAL through its own layer, may use `fdatasync`, and reuses WAL space
  after checkpoints, which is one likely reason it is faster per record here.
- Append throughput on the shared runner varied between trials by up to about 40% from the median, so treat the
  ratios as rough.
- **This is a speed measurement, not proof of durability.** The runner's disk was mounted with `nobarrier`, so
  `fsync` there did not make the device flush its write cache, and the per-record rows show system-call cost on a VM.
  More generally, an ordinary `fsync` alone does not establish that a device's write cache was flushed (on macOS
  that takes `F_FULLFSYNC`, which this code does not call). No run here shows that records survive power loss.
- The sample flight logged about 935 samples per second (64,542 in 69 s), far below either rate. A drone's flight
  computer will be slower; rerun `scripts/bench_report.sh` on the target hardware.

### Historical: one cloud VM, first published 2026-11-10

Measured with `fseal-bench records.tsv <dir> 5` on the same 64,542-record conversion; Intel Xeon @ 2.10 GHz,
2 vCPUs, ext4 on a cloud VM disk, SQLite 3.45.1. Its raw output, commit, compiler and mount options were not committed,
so it cannot be checked from this repository ([details](../docs/bench/README.md)). Medians at 1,000-record batches:
plain 419,931, FlightSeal 266,036, SQLite 271,519 records/s; every record: 5,313, 5,605 and 6,284 records/s. Verify
213 ms, torn-record recovery 339 ms.
