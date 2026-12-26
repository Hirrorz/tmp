"""Offline regression tests. Run from the generator folder with python3 -m unittest discover -s tests."""

import json
import shutil
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from generate import generate
from workload import SPEC, config_for, requests, validate

ROOT = Path(__file__).resolve().parents[1]


def read(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


def test_cases():
    for key in SPEC["presets"]:
        yield key, {}
    for mode in ("poisson", "gamma", "constant", "batch", "periodic", "burst", "piecewise", "empirical"):
        yield "mixed", dict(arrival=dict(mode=mode), count=7, seed=0)
    for mode in (
        "normal",
        "lognormal",
        "uniform",
        "loguniform",
        "pareto",
        "bimodal",
        "histogram",
        "empirical",
        "sequence",
        "fixed",
        "alternating",
    ):
        yield "mixed", dict(length=dict(mode=mode), count=10, seed=99)
    for mode in (
        "fixed",
        "uniform",
        "zero_beta",
        "beta",
        "bimodal",
        "conditional",
        "histogram",
        "sequence",
        "alternate",
    ):
        yield "mixed", dict(hit=dict(mode=mode, alpha=0.5), count=8, seed=4294967295)
    for cache in ("pool", "target", "session"):
        yield (
            "mixed",
            dict(
                cache=dict(mode=cache, gap_ms=0),
                length=dict(max=1024),
                hit=dict(mode="fixed", fixed=0.75),
                count=48,
                tokens=dict(min=10, max=2147483647),
            ),
        )


class WorkloadTest(unittest.TestCase):
    def test_presets_and_limits(self):
        for key in SPEC["presets"]:
            with self.subTest(key=key):
                c = config_for(key)
                rows = list(requests(c))
                self.assertTrue(rows)
                self.assertEqual(rows, list(requests(c)))
                self.assertEqual(len(set(r["request_id"] for r in rows)), len(rows))
                if c["count"]:
                    self.assertEqual(len(rows), c["count"])
                else:
                    self.assertLess(rows[-1]["arrival_ms"], 1000 * c["duration_s"])
                self.assertGreater(rows[-1]["arrival_ms"], 1000)
                self.assertEqual(rows, sorted(rows, key=lambda r: r["arrival_ms"]))
                for row in rows:
                    length = row["input_length"]
                    self.assertTrue(c["length"]["min"] <= length <= c["length"]["max"])
                    self.assertEqual(length % c["length"]["align"], 0)
                    self.assertEqual(row["target_hit_length"] % c["hit"]["block"], 0)
                    self.assertEqual(row["prefill_length"] + row["target_hit_length"], length)
                    self.assertGreaterEqual(row["prefill_length"], c["hit"]["min_new"])
                    if key == "same_q":
                        self.assertEqual(row["prefill_length"], 2048)
                    if key == "same_l":
                        self.assertEqual(length, 32768)

    def test_counterfactual_arrivals(self):
        left = list(requests(config_for("mixed")))
        right = list(requests(config_for("mixed", {"arrival": {"cv": 3}})))
        self.assertNotEqual(left, right)
        for l, r in zip(left, right):
            l.pop("arrival_ms")
            r.pop("arrival_ms")
            self.assertEqual(l, r)

    def test_constant_and_segments(self):
        c = config_for("chat", dict(arrival=dict(mode="constant", qps=4), count=0, duration_s=2))
        self.assertEqual([r["arrival_ms"] for r in requests(c)], list(range(0, 2000, 250)))
        c.update(count=200, duration_s=0)
        c["arrival"].update(mode="piecewise", segments=[[1, 0], [1, 10], [1, 0]])
        self.assertTrue(all(1000 <= r["arrival_ms"] % 3000 < 2000 for r in requests(c)))

    def test_target_rounding_and_alignment(self):
        c = config_for(
            "mixed",
            dict(
                count=3,
                length=dict(mode="fixed", fixed=2048),
                hit=dict(mode="sequence", values=[0, 0.56, 1], block=128, min_new=1),
            ),
        )
        self.assertEqual([r["target_hit_length"] for r in requests(c)], [0, 1024, 1920])
        c["hit"]["min_new"] = 0
        self.assertEqual(list(requests(c))[-1]["target_hit_length"], 2048)

    def test_templates_generate_valid_trace(self):
        for mode in ("pool", "target", "session"):
            with self.subTest(mode=mode), TemporaryDirectory() as d:
                c = config_for(
                    "mixed",
                    dict(
                        count=20,
                        arrival=dict(mode="constant", qps=1),
                        length=dict(mode="fixed", fixed=384, max=2048),
                        hit=dict(mode="fixed", fixed=0.5, block=64),
                        cache=dict(mode=mode, gap_ms=500, reuse=1, turns=4),
                    ),
                )
                dest = Path(d) / "result"
                stats = generate(c, dest)
                meta = read(dest / "trace_meta.jsonl")
                rows = read(dest / "trace.jsonl")
                pool = {
                    int(r["request_id"].split("_")[1]): r["token_ids"]
                    for r in read(dest / "prefix_pool.jsonl")
                }
                self.assertEqual(sum(len(x["token_ids"]) for x in rows), stats["input_tokens"])
                for i, (r, m) in enumerate(zip(rows, meta)):
                    self.assertEqual(set(r), {"request_id", "arrival_ms", "token_ids"})
                    self.assertEqual((r["request_id"], r["arrival_ms"]), (m["request_id"], m["arrival_ms"]))
                    self.assertEqual(len(r["token_ids"]), m["input_length"])
                    self.assertTrue(all(1000 <= n <= 30000 for n in r["token_ids"]))
                    h = m["target_hit_length"]
                    if mode == "pool":
                        prefix = pool[m["prefix_id"]]
                        self.assertEqual(prefix[:h], r["token_ids"][:h])
                    elif mode == "session":
                        if i % 4 == 0:
                            self.assertEqual(h, 0)
                        else:
                            parent = rows[m["parent_index"] - 1]
                            self.assertEqual(parent["token_ids"][:h], r["token_ids"][:h])
                            self.assertGreaterEqual(r["arrival_ms"] - parent["arrival_ms"], 500)
                    else:
                        self.assertFalse(pool)
                with self.assertRaises(ValueError):
                    generate(c, dest)

    def test_errors(self):
        for patch in [
            dict(hit=dict(fixed=1.1)),
            dict(length=dict(min=300, max=305, align=128)),
            dict(arrival=dict(mode="piecewise", segments=[[1, 0]])),
            dict(hit=dict(mode="conditional", matrix=[])),
            dict(hit=dict(block=0)),
            dict(cache=dict(mode="broken")),
            dict(seed=-1),
            dict(count=1, duration_s=2),
            dict(count=0, duration_s=0),
            dict(tokens=dict(min=20, max=5)),
        ]:
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                validate(config_for("mixed", patch))

    @unittest.skipUnless(shutil.which("node"), "可选的 Node.js 跨端一致性测试")
    def test_engine_parity(self):
        tests = list(test_cases())
        result = subprocess.run(
            ["node", str(ROOT / "tests/parity.cjs")],
            input=json.dumps(tests),
            text=True,
            capture_output=True,
            check=True,
        )
        lines = result.stdout.splitlines()
        self.assertEqual(len(lines), len(tests))
        with TemporaryDirectory() as d:
            for i, ((preset, patch), line) in enumerate(zip(tests, lines)):
                with self.subTest(preset=preset, patch=patch):
                    folder = Path(d) / str(i)
                    js = json.loads(line)
                    stats = generate(config_for(preset, patch), folder, "trace" not in js)
                    self.assertEqual(stats, js["stats"])
                    py = read(folder / "trace_meta.jsonl")
                    self.assertEqual(len(py), len(js["rows"]))
                    for left, right in zip(py, js["rows"]):
                        self.assertEqual(left, right)
                    if "trace" in js:
                        self.assertEqual(read(folder / "trace.jsonl"), js["trace"])
                        self.assertEqual(read(folder / "prefix_pool.jsonl"), js["pool"])


if __name__ == "__main__":
    unittest.main()
