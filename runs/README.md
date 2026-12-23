# Autonomous run logs

This folder holds the evidence of unattended agent runs.

For each run:

- `<run-id>.jsonl`: the event log. One JSON object per line, written and flushed to disk as each event happens. Timestamps are UTC. Sequence numbers are consecutive from 1.
- `<run-id>.checkpoint.json`: state needed to resume a run after a crash or stop.
- `<run-id>.summary.md` and `.json`: generated from the event log by `npm run auto:summary`. Nothing is typed in by hand.

Nothing here is written by hand, and nothing is backdated. Run `npm run auto:validate -- --run <run-id> --require-window` to check a log. The check recomputes every figure from the events and fails on any edit, gap or credential-like value.

`.lock` and `*.tmp` are transient and git-ignored.