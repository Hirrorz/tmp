"""Deterministic synthetic prefill workloads. No model execution or simulated latency."""

from __future__ import annotations

import bisect
import copy
import json
import math
from collections import deque
from pathlib import Path

SPEC = json.loads(Path(__file__).with_name("presets.json").read_text(encoding="utf-8"))
MASK = 0xFFFFFFFF
HIT_BANDS = [(0, 0), (0, 0.50), (0.50, 0.80), (0.80, 0.95), (0.95, 1)]


def merge(base, update):
    result = copy.deepcopy(base)
    if not isinstance(update, dict):
        raise ValueError("配置必须是 JSON 对象")
    for key, value in update.items():
        if key not in base:
            raise ValueError(f"未知配置项 {key}")
        result[key] = merge(base[key], value) if isinstance(base[key], dict) else copy.deepcopy(value)
    return result


def config_for(name="mixed", overrides=None):
    if name not in SPEC["presets"]:
        raise ValueError(f"未知场景 {name}")
    patch = {k: v for k, v in SPEC["presets"][name].items() if k not in ("title", "description")}
    c = merge(SPEC["defaults"], dict(patch, preset=name))
    overrides = {} if overrides is None else overrides
    check(isinstance(overrides, dict), "配置必须是 JSON 对象")
    if overrides.get("count") and "duration_s" not in overrides:
        c["duration_s"] = 0
    if overrides.get("duration_s") and "count" not in overrides:
        c["count"] = 0
    return merge(c, overrides)


def check(ok, msg):
    if not ok:
        raise ValueError(msg)


def num(v, lo=0, hi=1e12, integer=False):
    return type(v) in (int, float) and lo <= v <= hi and (not integer or type(v) is int)


def validate(c):
    a, l, h, k, tok = (c[key] for key in ("arrival", "length", "hit", "cache", "tokens"))
    check(c["version"] == 1 and c["preset"] in SPEC["presets"], "场景或版本无效")
    check(num(c["seed"], 0, MASK, True), "seed 应为 32 位非负整数")
    check(
        num(c["count"], 0, 10000000, True)
        and num(c["duration_s"], 0, 1e7)
        and ((c["count"] > 0) != (c["duration_s"] > 0)),
        "条数或时长必须且只能有一项大于 0",
    )
    check(
        a["mode"]
        in ["constant", "poisson", "gamma", "burst", "periodic", "piecewise", "batch", "empirical"],
        "不支持的到达分布",
    )
    check(
        l["mode"]
        in [
            "fixed",
            "uniform",
            "loguniform",
            "normal",
            "lognormal",
            "pareto",
            "bimodal",
            "histogram",
            "empirical",
            "sequence",
            "alternating",
        ],
        "不支持的 L 分布",
    )
    check(
        h["mode"]
        in [
            "fixed",
            "uniform",
            "beta",
            "zero_beta",
            "bimodal",
            "histogram",
            "conditional",
            "sequence",
            "alternate",
            "fixed_q",
            "history",
        ],
        "不支持的 Hit 分布",
    )
    check(k["mode"] in ["pool", "session", "target"], "不支持的缓存模式")
    check(num(a["qps"], 1e-6, 1e6) and num(a["cv"], 0.01, 20), "QPS 必须为正，CV 取 0.01 至 20")
    check(num(a["period_s"], 0.001, 1e7) and num(a["batch"], 1, 10000000, True), "周期或批大小无效")
    if a["mode"] in ("burst", "periodic"):
        check(num(a["peak"], a["qps"], 1e6), "峰值 QPS 不能小于基础 QPS")
        if a["mode"] == "burst":
            check(num(a["burst_s"], 0.001, a["period_s"]), "突发时长必须为正且不超过周期")
    if a["mode"] == "piecewise":
        rows = a["segments"]
        check(
            isinstance(rows, list)
            and rows
            and all(
                isinstance(r, list) and len(r) == 2 and num(r[0], 0.001, 1e7) and num(r[1], 0, 1e6)
                for r in rows
            )
            and any(r[1] for r in rows),
            "分段应为 [[秒数, QPS], ...] 且不能全为零流量",
        )
    if a["mode"] == "empirical":
        xs = a["timestamps_ms"]
        check(
            isinstance(xs, list) and xs and all(num(x) for x in xs) and xs == sorted(xs),
            "实测到达时间须为非负递增毫秒数组",
        )
        check(c["count"] <= len(xs), "请求数超过时间戳样本数")
    check(
        num(l["min"], 1, 10000000, True)
        and num(l["max"], l["min"], 10000000, True)
        and num(l["align"], 1, l["max"], True)
        and math.ceil(l["min"] / l["align"]) <= l["max"] // l["align"],
        "L 范围内没有可对齐的长度",
    )
    if l["mode"] == "fixed":
        check(
            num(l["fixed"], l["min"], l["max"], True) and l["fixed"] % l["align"] == 0,
            "固定 L 必须在范围内且对齐",
        )
    if l["mode"] in ("sequence", "empirical"):
        check(
            isinstance(l["samples"], list)
            and l["samples"]
            and all(num(x, l["min"], l["max"], True) for x in l["samples"]),
            "长度样本为空或超出 L 范围",
        )
    check(
        num(l["sd"], 0.0001)
        and num(l["center"], 0.0001)
        and num(l["sigma"], 0.0001, 10)
        and num(l["alpha"], 0.001, 100),
        "长度分布参数无效",
    )
    check(
        num(l["split"], 0, 1) and num(l["long_start"], l["split"], 1) and num(l["long_weight"], 0, 1),
        "双峰比例需在 [0,1]，短区间不能超过长区间",
    )
    for obj, lo, hi in [(l, l["min"], l["max"]), (h, 0, 1)]:
        if obj["mode"] == "histogram":
            bins = obj["bins"]
            check(
                isinstance(bins, list)
                and bins
                and all(
                    isinstance(r, list)
                    and len(r) == 3
                    and num(r[0], lo, hi)
                    and num(r[1], r[0], hi)
                    and num(r[2])
                    for r in bins
                )
                and sum(r[2] for r in bins) > 0,
                "直方图需要有效的 [下界, 上界, 权重]，检查范围和权重",
            )
            if obj is l:
                check(
                    all(math.ceil(x / l["align"]) <= math.floor(y / l["align"]) for x, y, _ in bins),
                    "L 直方图中有区间无法对齐",
                )
    check(
        num(h["min"], 0, 1)
        and num(h["max"], h["min"], 1)
        and all(num(h[x], 0, 1) for x in ("fixed", "zero", "high_weight")),
        "命中率配置范围为 0 至 1",
    )
    check(num(h["alpha"], 0.05, 1000) and num(h["beta"], 0.05, 1000), "Beta 参数范围为 0.05 至 1000")
    check(
        num(h["block"], 1, 10000000, True) and num(h["min_new"], 0, l["min"], True),
        "block 必须为正整数，最少新增量不得超过最短 L",
    )
    if h["mode"] == "sequence":
        check(
            isinstance(h["values"], list) and h["values"] and all(num(x, 0, 1) for x in h["values"]),
            "命中率序列无效",
        )
    if h["mode"] == "fixed_q":
        check(num(h["q"], h["min_new"], l["min"], True), "固定 Q 必须在最少新增量和最短 L 之间")
    if h["mode"] == "history":
        check(k["mode"] == "session", "历史复用仅适用于会话模式")
    if h["mode"] == "conditional":
        rows = h["matrix"]
        check(isinstance(rows, list) and rows, "条件矩阵不能为空")
        last = 0
        for i, row in enumerate(rows):
            check(
                isinstance(row, list)
                and len(row) == 6
                and all(num(x) for x in row[1:])
                and sum(row[1:]) > 0,
                "条件矩阵每行需要长度上限和 5 个非负权重",
            )
            check(
                row[0] is None if i == len(rows) - 1 else num(row[0], last + 1, 1e10, True),
                "矩阵 L 上限必须递增，最后一行以 null 兜底",
            )
            last = row[0]
    check(num(k["pool_size"], 1, 100000, True) and num(k["zipf"], 0, 10), "前缀池大小或 Zipf 参数无效")
    check(
        num(k["reuse"], 0, 1)
        and num(k["gap_ms"])
        and num(k["turns"], 1, 1024, True)
        and type(k["grow"]) is bool,
        "会话参数无效",
    )
    check(
        num(tok["min"], 0, 2**31 - 2, True) and num(tok["max"], tok["min"] + 1, 2**31 - 1, True),
        "token ID 区间应至少包含两个非负整数",
    )


def mix(x):
    x &= MASK
    x = ((x ^ (x >> 16)) * 0x7FEB352D) & MASK
    x = ((x ^ (x >> 15)) * 0x846CA68B) & MASK
    return (x ^ (x >> 16)) & MASK


class RNG:
    """Shared with web/engine.js. Independent streams for time, length, hit, and reuse."""

    def __init__(self, seed, stream):
        self.s = mix(seed ^ ((stream * 0x9E3779B9) & MASK)) or 1

    def random(self):
        s = self.s
        s ^= (s << 13) & MASK
        s ^= s >> 17
        s ^= (s << 5) & MASK
        self.s = s
        return (s + 0.5) / 4294967296

    def uniform(self, x, y):
        return x + self.random() * (y - x)

    def normal(self):
        return math.sqrt(-2 * math.log(self.random())) * math.cos(2 * math.pi * self.random())

    def gamma(self, shape):
        if shape < 1:
            return self.gamma(shape + 1) * self.random() ** (1 / shape)
        d = shape - 1 / 3
        while True:
            x = self.normal()
            v = 1 + x / math.sqrt(9 * d)
            if v <= 0:
                continue
            v = v**3
            if math.log(self.random()) < 0.5 * x * x + d * (1 - v + math.log(v)):
                return d * v

    def weighted(self, weights):
        x = self.random() * sum(weights)
        for i, w in enumerate(weights):
            x -= w
            if x < 0:
                return i
        return len(weights) - 1


def arrivals(c):
    a = c["arrival"]
    mode, qps = a["mode"], a["qps"]
    rng = RNG(c["seed"], 1)
    if mode == "empirical":
        yield from a["timestamps_ms"]
        return
    if mode in ("burst", "piecewise", "periodic"):
        # Invert cumulative intensity for a cyclic piecewise-constant Poisson process.
        if mode == "burst":
            stages = [(a["burst_s"], a["peak"]), (a["period_s"] - a["burst_s"], qps)]
        elif mode == "periodic":
            stages = [
                (
                    a["period_s"] / 128,
                    qps + (a["peak"] - qps) * (1 - math.cos(2 * math.pi * (i + 0.5) / 128)) / 2,
                )
                for i in range(128)
            ]
        else:
            stages = a["segments"]
        rate_ends, starts = [], []
        seconds = mass = 0
        for dt, rate in stages:
            if rate * dt > 0:
                starts.append((seconds, mass, rate))
                mass += dt * rate
                rate_ends.append(mass)
            seconds += dt
        hazard = 0
        while True:
            hazard -= math.log(rng.random())
            cycle, pos = divmod(hazard, mass)
            start, prior, rate = starts[min(len(starts) - 1, bisect.bisect_right(rate_ends, pos))]
            yield (cycle * seconds + start + (pos - prior) / rate) * 1000
    else:
        i = 0
        elapsed = 0
        shape = 1 / (a["cv"] ** 2)
        while True:
            if mode == "constant":
                elapsed = i / qps
            elif mode == "batch":
                elapsed = (i // a["batch"]) * a["period_s"]
            elif mode == "poisson":
                elapsed -= math.log(rng.random()) / qps
            else:
                elapsed += rng.gamma(shape) / shape / qps
            yield elapsed * 1000
            i += 1


def sample_l(l, rng, i):
    m, lo, hi, step = l["mode"], l["min"], l["max"], l["align"]
    if m == "histogram":
        lo, hi, _ = l["bins"][rng.weighted([r[2] for r in l["bins"]])]
    low, high = math.ceil(lo / step) * step, math.floor(hi / step) * step
    if m == "fixed":
        return l["fixed"]
    if m in ("uniform", "histogram"):
        return low + int(rng.random() * ((high - low) // step + 1)) * step
    if m in ("empirical", "sequence"):
        xs = l["samples"]
        x = xs[i % len(xs) if m == "sequence" else int(rng.random() * len(xs))]
    elif m == "alternating":
        return low if i % 2 == 0 else high
    elif m == "loguniform":
        x = math.exp(rng.uniform(math.log(lo), math.log(hi)))
    elif m == "normal":
        x = l["center"] + l["sd"] * rng.normal()
    elif m == "lognormal":
        x = l["center"] * math.exp(l["sigma"] * rng.normal())
    elif m == "pareto":
        x = lo / (1 - rng.random() * (1 - (lo / hi) ** l["alpha"])) ** (1 / l["alpha"])
    elif m == "bimodal":
        f = (
            rng.uniform(l["long_start"], 1)
            if rng.random() < l["long_weight"]
            else rng.uniform(0, l["split"])
        )
        x = lo + (hi - lo) * f
    return max(low, min(high, math.floor(x / step + 0.5) * step))


def sample_h(h, rng, length, history, i):
    m = h["mode"]
    if m == "history":
        return history
    if m == "fixed_q":
        return length - h["q"]
    if m == "fixed":
        f = h["fixed"]
    elif m == "sequence":
        f = h["values"][i % len(h["values"])]
    elif m == "alternate":
        f = h["max"] if i % 2 else 0
    elif m == "conditional":
        row = next(row for row in h["matrix"] if row[0] is None or length <= row[0])
        f = rng.uniform(*HIT_BANDS[rng.weighted(row[1:])])
    elif m == "histogram":
        lo, hi, _ = h["bins"][rng.weighted([r[2] for r in h["bins"]])]
        f = rng.uniform(lo, hi)
    elif m == "bimodal":
        f = rng.uniform(0.8, 1) if rng.random() < h["high_weight"] else rng.uniform(0, 0.2)
        f = h["min"] + (h["max"] - h["min"]) * f
    elif m == "uniform":
        f = rng.uniform(h["min"], h["max"])
    elif m == "zero_beta" and rng.random() < h["zero"]:
        f = 0
    else:
        x, y = rng.gamma(h["alpha"]), rng.gamma(h["beta"])
        f = h["min"] + (h["max"] - h["min"]) * (x / (x + y))
    return math.floor(f * length + 1e-9)


def requests(c):
    """Yield compact rows, without retaining previous requests' token arrays."""
    validate(c)
    l, h, k = c["length"], c["hit"], c["cache"]
    rng_l, rng_h, rng_k = [RNG(c["seed"], stream) for stream in (2, 3, 4)]
    weights, total = [], 0
    if k["mode"] == "pool":
        for rank in range(1, k["pool_size"] + 1):
            total += rank ** (-k["zipf"])
            weights.append(total)
    pending, ready = deque(), []
    for i, stamp in enumerate(arrivals(c)):
        stamp = math.floor(stamp * 1000 + 0.5) / 1000
        if (c["count"] and i >= c["count"]) or (c["duration_s"] and stamp >= c["duration_s"] * 1000):
            break
        check(i < 10000000, "超过 1000 万条，请减小时间窗口或 QPS")
        length = sample_l(l, rng_l, i)
        sid = parent = pid = None
        turn, history = 1, 0
        if k["mode"] == "session":
            while pending and pending[0][0] + k["gap_ms"] <= stamp:
                ready.append(pending.popleft())
            sid = i + 1
            if ready and rng_k.random() < k["reuse"]:
                j = int(rng_k.random() * len(ready))
                _, sid, prior, history, parent = ready[j]
                ready[j] = ready[-1]
                ready.pop()
                turn = prior + 1
                if k["grow"]:
                    length = min(l["max"] // l["align"] * l["align"], history + length)
            if turn < k["turns"]:
                pending.append((stamp, sid, turn, length, i + 1))
        requested = sample_h(h, rng_h, length, history, i)
        cap = min(requested, length - h["min_new"])
        if k["mode"] == "session":
            cap = min(cap, history)
        hit = cap // h["block"] * h["block"]
        if k["mode"] == "pool" and hit:
            pid = 1 + bisect.bisect_left(weights, rng_k.random() * total)
        yield dict(
            request_id=f"req_{i + 1:07d}",
            arrival_ms=stamp,
            input_length=length,
            requested_hit_length=requested,
            target_hit_length=hit,
            target_hit_ratio=math.floor(hit / length * 1e8 + 0.5) / 1e8,
            prefill_length=length - hit,
            session_id=sid,
            turn_id=turn if sid else None,
            parent_index=parent,
            prefix_id=pid,
            scenario=c["preset"],
        )


def parts_for(c, row, index, live):
    """Compact token recipe. Negative sources are pool entries, positive are request tails."""
    h = row["target_hit_length"]
    recipe = []
    mode = c["cache"]["mode"]
    if mode == "target":
        h = 0
    elif row["prefix_id"]:
        recipe.append((-row["prefix_id"], h))
    elif row["parent_index"]:
        remaining = h
        for source, count in live.pop(row["parent_index"]):
            if not remaining:
                break
            recipe.append((source, min(count, remaining)))
            remaining -= min(count, remaining)
    if row["input_length"] > h:
        recipe.append((index, row["input_length"] - h))
    if mode == "session" and row["turn_id"] < c["cache"]["turns"]:
        live[index] = recipe
    return recipe


def tokens_for(c, source, count):
    """Pool and private tails use disjoint first-token bands to enforce the splice."""
    lo, hi = c["tokens"]["min"], c["tokens"]["max"]
    span = hi - lo + 1
    base = mix(c["seed"] ^ 0x6A09E667)
    if count:
        if source < 0:
            yield lo + (base - source - 1) % (span // 2)
        else:
            yield lo + span // 2 + (base + source - 1) % (span - span // 2)
        # The continuation of a pool prefix must differ from a private tail's first token.
        width = span // 2 if source < 0 else span
        s = mix(base ^ (source & MASK)) or 1
        for _ in range(count - 1):
            s = (1664525 * s + 1013904223) & MASK
            yield lo + (s * width >> 32)
