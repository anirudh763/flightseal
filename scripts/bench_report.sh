#!/usr/bin/env bash
# Benchmark evidence: Release build, pinned PX4 sample, 5 trials each in a fresh directory.
#   scripts/bench_report.sh OUTDIR
# Writes OUTDIR/{provenance.txt,environment.txt,commands.txt,trial-N/*,summary.md,summary.json}.
# A hosted runner measures performance only; it says nothing about persistence across power loss.
set -euo pipefail

OUT=${1:?usage: scripts/bench_report.sh OUTDIR}
TRIALS=5
ROOT=$(cd "$(dirname "$0")/.." && pwd)
BUILD="$ROOT/build-release"
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
: > "$OUT/commands.txt"
run() { printf '%s\n' "$*" >> "$OUT/commands.txt"; "$@"; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

# 1. Release build with the repository's CMake toolchain; compile_commands.json records the exact flags.
run cmake -S "$ROOT" -B "$BUILD" -DCMAKE_BUILD_TYPE=Release -DFSEAL_SANITIZE=OFF -DCMAKE_EXPORT_COMPILE_COMMANDS=ON
run cmake --build "$BUILD" -j --target fseal-cli fseal-bench

# 2. Pinned PX4 sample. fetch_sample.py rejects a mismatching download; check the file on disk again here.
URL=$(python3 -c "import sys; sys.path.insert(0, '$ROOT/tools'); import fetch_sample; print(fetch_sample.URL)")
WANT=$(python3 -c "import sys; sys.path.insert(0, '$ROOT/tools'); import fetch_sample; print(fetch_sample.SHA256)")
SAMPLE=$(run python3 "$ROOT/tools/fetch_sample.py" "$OUT/sample")
GOT=$(sha256 "$SAMPLE")
if [ "$GOT" != "$WANT" ]; then echo "checksum mismatch: $SAMPLE is $GOT, pinned $WANT" >&2; exit 1; fi
run python3 "$ROOT/tools/ulog_to_records.py" "$SAMPLE" > "$OUT/records.tsv"
RECORDS=$(wc -l < "$OUT/records.tsv" | tr -d ' ')
{
  echo "source_url: $URL"
  echo "source_sha256: $GOT (pinned in tools/fetch_sample.py, verified after download)"
  echo "provenance: PX4/pyulog test/sample.ulg at a fixed commit, BSD-3-Clause (docs/samples/LICENSE-pyulog.txt)"
  echo "converter: tools/ulog_to_records.py with pyulog $(python3 -c 'import importlib.metadata as m; print(m.version("pyulog"))')"
  echo "records: $RECORDS"
  echo "records_tsv_sha256: $(sha256 "$OUT/records.tsv")"
} > "$OUT/provenance.txt"
rm -rf "$OUT/sample"

# 3. Environment and build flags.
{
  echo "tested_commit: ${TESTED_SHA:-$(git -C "$ROOT" rev-parse HEAD)}"
  echo "run_date_utc: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "ci_run_url: ${CI_RUN_URL:-local run, no CI URL}"
  echo "os: $(uname -s) $(uname -r) $(uname -m)"
  [ -r /etc/os-release ] && echo "distro: $(. /etc/os-release; echo "$PRETTY_NAME")"
  if command -v lscpu >/dev/null; then echo "cpu: $(lscpu | sed -n 's/^Model name: *//p' | head -1)"
  else echo "cpu: $(sysctl -n machdep.cpu.brand_string 2>/dev/null || echo unknown)"; fi
  echo "cores_online: $(getconf _NPROCESSORS_ONLN)"
  echo "compiler: $(sed -n 's/^CMAKE_CXX_COMPILER:[A-Z]*=//p' "$BUILD/CMakeCache.txt") | $("$(sed -n 's/^CMAKE_CXX_COMPILER:[A-Z]*=//p' "$BUILD/CMakeCache.txt")" --version | head -1)"
  echo "cmake: $(cmake --version | head -1)"
  echo "build_type: Release"
  echo "bench_compile_command: $(python3 -c "import json,sys; print(next(e['command'] for e in json.load(open('$BUILD/compile_commands.json')) if e['file'].endswith('bench/bench.cpp')))")"
  echo "durability: fseal-bench fsync (FlightSeal, plain) / COMMIT with SQLite WAL synchronous=FULL, every 1000 records and every record (5000-record subset); fseal append default batch sync. Plain fsync only, no F_FULLFSYNC."
} > "$OUT/environment.txt"

# 4. Trials: each gets a fresh mktemp -d directory, so no log, receipt or SQLite file is reused.
for t in $(seq 1 "$TRIALS"); do
  T="$OUT/trial-$t"; mkdir -p "$T"
  W=$(mktemp -d)
  {
    echo "workdir: $W"
    if command -v findmnt >/dev/null; then findmnt -no FSTYPE,OPTIONS,SOURCE -T "$W"; else df -h "$W" | tail -1; fi
  } > "$T/filesystem.txt"
  run "$BUILD/fseal-bench" "$OUT/records.tsv" "$W" 1 > "$T/bench.txt"
  PUB=$(run "$BUILD/fseal" keygen "$W/key.pem")
  run "$BUILD/fseal" append "$W/px4.fseal" --key "$W/key.pem" --receipts "$W/px4.receipts" < "$OUT/records.tsv"
  run python3 - "$BUILD/fseal" verify "$W/px4.fseal" --receipts "$W/px4.receipts" --pubkey "$PUB" > "$T/verify.txt" <<'PY'
import subprocess, sys, time
t = time.perf_counter()
r = subprocess.run(sys.argv[1:], capture_output=True, text=True)
elapsed = time.perf_counter() - t
print(f"exit_status: {r.returncode}\nelapsed_ms: {elapsed * 1e3:.1f}\nstdout: {r.stdout.strip()}")
sys.exit(r.returncode)
PY
  rm -rf "$W"
done

# 5. Medians across trials.
python3 - "$OUT" "$TRIALS" <<'PY'
import json, re, statistics, sys
from pathlib import Path
out, n = Path(sys.argv[1]), int(sys.argv[2])
rows, verify_bench, recover, verify_cli = {}, [], [], []
for t in range(1, n + 1):
    text = (out / f"trial-{t}/bench.txt").read_text()
    for m in re.finditer(r"^\| (.+?) \| (.+?) \| (\d+) \| (\d+) \| ([\d.]+) \| ([\d.]+) MB \|$", text, re.M):
        rows.setdefault((m[1], m[2], int(m[3])), []).append((int(m[4]), float(m[5]), float(m[6])))
    verify_bench.append(float(re.search(r"Verify all \d+ records .*?: ([\d.]+) ms", text)[1]))
    recover.append(float(re.search(r"Recover after .*?: ([\d.]+) ms", text)[1]))
    verify_cli.append(float(re.search(r"elapsed_ms: ([\d.]+)", (out / f"trial-{t}/verify.txt").read_text())[1]))
med = statistics.median
summary = {
    "trials": n,
    "units": {"records_per_s": "records/s", "payload_mb_per_s": "MB/s (1e6 bytes)", "file_mb": "MB (1e6 bytes)", "time": "ms"},
    "append": [{"system": s, "durable_every": d, "records": r,
                "records_per_s": {"raw": [v[0] for v in vals], "median": med(v[0] for v in vals)},
                "payload_mb_per_s": {"raw": [v[1] for v in vals], "median": med(v[1] for v in vals)},
                "file_mb": {"raw": [v[2] for v in vals], "median": med(v[2] for v in vals)}}
               for (s, d, r), vals in rows.items()],
    "scan_all_records_ms": {"raw": verify_bench, "median": med(verify_bench)},
    "recover_torn_tail_ms": {"raw": recover, "median": med(recover)},
    "fseal_verify_with_receipts_ms": {"raw": verify_cli, "median": med(verify_cli)},
}
(out / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
lines = [f"# Benchmark summary ({n} trials, medians; raw values in summary.json)", "",
         "| system | durable every | records | records/s | MB/s of payload | file size |", "|---|---|---|---|---|---|"]
for a in summary["append"]:
    lines.append(f"| {a['system']} | {a['durable_every']} | {a['records']:,} | {a['records_per_s']['median']:,.0f} | "
                 f"{a['payload_mb_per_s']['median']:.1f} | {a['file_mb']['median']:.1f} MB |")
lines += ["", f"- scan() of all records (fseal-bench): {med(verify_bench):.1f} ms",
          f"- recover after a torn final record (fseal-bench): {med(recover):.1f} ms",
          f"- `fseal verify` with receipts and trusted key, end to end: {med(verify_cli):.1f} ms"]
(out / "summary.md").write_text("\n".join(lines) + "\n")
print("\n".join(lines))
PY

# The 27 MB converted input is reproducible from provenance.txt; keep only its hash.
rm -f "$OUT/records.tsv"
