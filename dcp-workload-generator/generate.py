#!/usr/bin/env python3
"""Streaming CLI for the offline DCP workload generator (Python 3.9+)."""

import argparse
import csv
import json
import math
import os
import tempfile
from collections import Counter
from contextlib import ExitStack
from pathlib import Path

from workload import SPEC, config_for, parts_for, requests, tokens_for, validate


def dump(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def write_trace(fp, config, req_id, arrival, parts):
    header = dump({"request_id": req_id, "arrival_ms": arrival})
    fp.write(header[:-1] + ',"token_ids":[')
    buf, first = [], True
    for source, count in parts:
        for token in tokens_for(config, source, count):
            buf.append(str(token))
            if len(buf) == 8192:
                fp.write(("" if first else ",") + ",".join(buf))
                first = False
                buf.clear()
    if buf:
        fp.write(("" if first else ",") + ",".join(buf))
    fp.write("]}\n")


def quantiles(hist):
    limits = {f"p{p}": math.ceil(sum(hist.values()) * p / 100) for p in (50, 95, 99)}
    done, out = 0, {}
    for x, n in sorted(hist.items()):
        done += n
        for name, k in limits.items():
            if done >= k:
                out.setdefault(name, x)
    return out


class Stats:
    def __init__(self):
        self.count = self.matches = self.total = self.hit = 0
        self.last = self.peak = 0
        self.second = -1
        self.lens, self.q = Counter(), Counter()

    def add(self, row):
        self.count += 1
        length, hit = row["input_length"], row["target_hit_length"]
        self.total += length
        self.hit += hit
        self.matches += int(hit > 0)
        self.lens[length] += 1
        self.q[length - hit] += 1
        self.last = row["arrival_ms"]
        sec = int(self.last // 1000)
        if sec != self.second:
            self.second, self.bucket = sec, 0
        self.bucket += 1
        self.peak = max(self.peak, self.bucket)

    def result(self, config, pool):
        if not self.count:
            raise ValueError("给定时间内没有请求，请提高 QPS、延长窗口或更改种子")
        window = config["duration_s"] or max(1, math.floor(self.last / 1000) + 1)
        return dict(
            requests=self.count,
            last_arrival_ms=self.last,
            window_s=window,
            avg_qps=self.count / window,
            peak_in_1s=self.peak,
            input_tokens=self.total,
            target_hit_tokens=self.hit,
            prefill_tokens=self.total - self.hit,
            request_hit_rate=self.matches / self.count,
            token_hit_rate=self.hit / self.total,
            input_length=quantiles(self.lens),
            prefill_length=quantiles(self.q),
            prefix_count=len(pool),
            prefix_tokens=sum(pool.values()),
            seed=config["seed"],
            scenario=config["preset"],
            cache_mode=config["cache"]["mode"],
        )


def generate(c, out, meta_only=False):
    validate(c)
    out = Path(out)
    if out.exists():
        raise ValueError(f"目录已存在，请指定新的 --out 路径以免混入旧数据：{out}")
    out.parent.mkdir(parents=True, exist_ok=True)
    stats, pool, live = Stats(), {}, {}
    with tempfile.TemporaryDirectory(prefix=".workload-", dir=out.parent) as tmp:
        work = Path(tmp) / "data"
        work.mkdir()
        (work / "workload_config.json").write_text(
            json.dumps(c, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        with ExitStack() as stack:

            def writer(name):
                return stack.enter_context((work / name).open("w", encoding="utf-8", newline=""))

            meta = writer("trace_meta.jsonl")
            preview = writer("preview.csv")
            if not meta_only:
                trace = writer("trace.jsonl")
                prefixes = writer("prefix_pool.jsonl")
            for i, row in enumerate(requests(c), 1):
                if i == 1:
                    table = csv.DictWriter(preview, fieldnames=list(row))
                    table.writeheader()
                stats.add(row)
                table.writerow(row)
                meta.write(dump(row) + "\n")
                pid = row["prefix_id"]
                if pid:
                    pool[pid] = max(pool.get(pid, 0), row["target_hit_length"])
                if not meta_only:
                    parts = parts_for(c, row, i, live)
                    write_trace(trace, c, row["request_id"], row["arrival_ms"], parts)
            if not meta_only:
                for pid, n in sorted(pool.items()):
                    write_trace(prefixes, c, f"prefix_{pid:07d}", 0, [(-pid, n)])
        summary = stats.result(c, pool)
        (work / "workload_stats.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
        if out.exists():
            raise FileExistsError(out)
        os.rename(work, out)
    return summary


def main():
    p = argparse.ArgumentParser(description=__doc__)
    src = p.add_mutually_exclusive_group()
    src.add_argument("--preset", choices=list(SPEC["presets"]))
    src.add_argument("--config", type=Path, help="网页导出的 JSON 配置或局部覆盖配置")
    p.add_argument("--list", action="store_true", help="列出场景")
    p.add_argument("--out", type=Path, default=Path("workload"))
    p.add_argument("--meta-only", action="store_true", help="仅预览统计和元数据，不生成 token 文件")
    size = p.add_mutually_exclusive_group()
    size.add_argument("--count", type=int)
    size.add_argument("--duration", type=float, metavar="SECONDS")
    p.add_argument("--seed", type=int)
    overrides = {
        "arrival": ("arrival", "mode", str),
        "qps": ("arrival", "qps", float),
        "cv": ("arrival", "cv", float),
        "length-dist": ("length", "mode", str),
        "min-length": ("length", "min", int),
        "max-length": ("length", "max", int),
        "align": ("length", "align", int),
        "fixed-length": ("length", "fixed", int),
        "hit-dist": ("hit", "mode", str),
        "hit-rate": ("hit", "fixed", float),
        "block": ("hit", "block", int),
        "hit-min": ("hit", "min", float),
        "hit-max": ("hit", "max", float),
        "cache": ("cache", "mode", str),
        "pool-size": ("cache", "pool_size", int),
        "zipf": ("cache", "zipf", float),
        "token-min": ("tokens", "min", int),
        "token-max": ("tokens", "max", int),
    }
    for flag, (_, _, cast) in overrides.items():
        p.add_argument("--" + flag, type=cast)
    args = p.parse_args()
    if args.list:
        for name, pre in SPEC["presets"].items():
            print(f"{name:14s} {pre['title']}  {pre['description']}")
        return
    try:
        patch = json.loads(args.config.read_text(encoding="utf-8-sig")) if args.config else {}
        if not isinstance(patch, dict):
            raise ValueError("配置必须是 JSON 对象")
        c = config_for(args.preset or patch.get("preset", "mixed"), patch)
        if args.seed is not None:
            c["seed"] = args.seed
        if args.count is not None:
            c.update(count=args.count, duration_s=0)
        if args.duration is not None:
            c.update(count=0, duration_s=args.duration)
        for flag, (part, key, _) in overrides.items():
            value = getattr(args, flag.replace("-", "_"))
            if value is not None:
                c[part][key] = value
        if args.hit_rate is not None:
            c["hit"]["mode"] = "fixed"
        if args.fixed_length is not None:
            c["length"].update(mode="fixed", min=args.fixed_length, max=args.fixed_length)
            c["cache"]["grow"] = False
        result = generate(c, args.out, args.meta_only)
        print(json.dumps(result, indent=2))
        print(f"已生成 {args.out.resolve()} · 命中量为目标值，需实机验证")
    except (ValueError, TypeError, OverflowError, OSError) as e:
        p.error(str(e))


if __name__ == "__main__":
    main()
