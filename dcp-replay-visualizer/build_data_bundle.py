#!/usr/bin/env python3
"""Build data_v2.js from the real concurrent v2 experiment (trace + 5 replay logs)."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

RUN_KEYS = {
    "fixed1": "fixed_cp1",
    "fixed2": "fixed_cp2",
    "fixed4": "fixed_cp4",
    "fixed8": "fixed_cp8",
    "dcp": "dcp",
}

KEEP_EVENT_FIELDS = {
    "init": ("rank", "limits", "digest", "model_id"),
    "plan": ("epoch", "previous", "width", "groups", "dispatch_ns"),
    "receipt": (
        "epoch", "width", "rank", "rows", "tokens", "ready_ns", "origin_ns",
        "executed_cp", "lane", "total_q", "mirror_rows", "context_index", "gathers",
    ),
    "drain": ("epoch", "rank", "done_ns"),
    "summary": None,  # keep all summary fields
}


def trim_event(row: dict) -> dict:
    event = row.get("event")
    keep = KEEP_EVENT_FIELDS.get(event)
    out = {"event": event}
    if keep is None:
        for key, value in row.items():
            if key not in ("event", "received_ns"):
                out[key] = value
    else:
        for key in keep:
            if key in row:
                out[key] = row[key]
    return out


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--trace", type=Path, required=True)
    parser.add_argument("--runs-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--name", default="20261225-dcp-concurrent / concurrent_mixed_v2 (window=8)")
    args = parser.parse_args()

    trace = []
    for line in args.trace.read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        trace.append(
            {
                "id": row["request_id"],
                "length": len(row["token_ids"]),
                "arrival_ms": row["arrival_ms"],
            }
        )

    runs = {}
    for short, key in RUN_KEYS.items():
        path = args.runs_dir / f"run_conc_v2_w8_{short}.jsonl"
        events = [trim_event(json.loads(line)) for line in path.read_text(encoding="utf-8").splitlines()]
        runs[key] = {"events": events, "source": str(path)}
        print(f"{key}: {len(events)} events")

    payload = {"name": args.name, "trace": trace, "runs": runs}
    text = "window.REPLAY_DEFAULT_RAW = " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n"
    args.output.write_text(text, encoding="utf-8")
    print(f"wrote {args.output} ({args.output.stat().st_size} bytes), {len(trace)} trace requests")


if __name__ == "__main__":
    main()
