# Benchmark summary (5 trials, medians; raw values in summary.json)

| system | durable every | records | records/s | MB/s of payload | file size |
|---|---|---|---|---|---|
| plain append (CRC only) | 1000 records | 64,542 | 525,967 | 217.4 | 27.7 MB |
| FlightSeal | 1000 records | 64,542 | 363,732 | 150.4 | 30.3 MB |
| SQLite WAL, synchronous=FULL | 1000 records | 64,542 | 214,682 | 88.7 | 30.4 MB |
| plain append (CRC only) | record | 5,000 | 4,132 | 2.5 | 3.1 MB |
| FlightSeal | record | 5,000 | 4,374 | 2.6 | 3.3 MB |
| SQLite WAL, synchronous=FULL | record | 5,000 | 7,707 | 4.6 | 3.6 MB |

- scan() of all records (fseal-bench): 87.2 ms
- recover after a torn final record (fseal-bench): 315.3 ms
- `fseal verify` with receipts and trusted key, end to end: 93.2 ms
