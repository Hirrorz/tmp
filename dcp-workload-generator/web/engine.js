// Deterministic browser implementation. The parity tests compare it with workload.py.
(function (root) {
  "use strict";
  const spec = root.spec;
  const bands = [
    [0, 0],
    [0, 0.5],
    [0.5, 0.8],
    [0.8, 0.95],
    [0.95, 1],
  ];
  const modes = {
    arrival: {
      constant: "恒定间隔",
      poisson: "泊松到达",
      gamma: "Gamma 到达",
      burst: "周期突发",
      piecewise: "分段流量",
      periodic: "平滑周期",
      batch: "批量到达",
      empirical: "时间戳样本",
    },
    length: {
      fixed: "固定长度",
      uniform: "均匀分布",
      loguniform: "对数均匀",
      normal: "正态分布",
      lognormal: "对数正态",
      pareto: "Pareto 长尾",
      bimodal: "双峰混合",
      histogram: "自定义直方图",
      empirical: "经验分布",
      sequence: "循环序列",
      alternating: "长短交替",
    },
    hit: {
      fixed: "固定命中率",
      uniform: "均匀分布",
      beta: "Beta 分布",
      zero_beta: "零膨胀 Beta",
      bimodal: "双峰分布",
      histogram: "自定义直方图",
      conditional: "按 L 条件分布",
      sequence: "循环序列",
      alternate: "高低交替",
      fixed_q: "固定新增 Q",
      history: "复用上一轮",
    },
    cache: { pool: "共享前缀池", session: "多轮会话", target: "仅标注目标" },
  };
  function check(ok, msg) {
    if (!ok) throw Error(msg);
  }
  function merge(src, patch) {
    check(patch && typeof patch === "object" && !Array.isArray(patch), "配置需为 JSON 对象");
    for (const [k, v] of Object.entries(patch)) {
      check(Object.hasOwn(src, k), "未知配置项 " + k);
      if (src[k] && typeof src[k] === "object" && !Array.isArray(src[k])) merge(src[k], v);
      else src[k] = JSON.parse(JSON.stringify(v));
    }
    return src;
  }
  function configFor(name = "mixed", patch = {}) {
    check(Object.hasOwn(spec.presets, name), "场景无效");
    const { title, description, ...fields } = spec.presets[name];
    const cfg = merge(JSON.parse(JSON.stringify(spec.defaults)), { ...fields, preset: name });
    if (patch.count && !("duration_s" in patch)) cfg.duration_s = 0;
    if (patch.duration_s && !("count" in patch)) cfg.count = 0;
    return merge(cfg, patch);
  }
  function validate(c) {
    const { arrival: a, length: l, hit: h, cache: k, tokens: tok } = c;
    const num = (x, lo = 0, hi = 1e12) => Number.isFinite(x) && x >= lo && x <= hi;
    const int = (x, lo = 0, hi = 1e12) => Number.isInteger(x) && num(x, lo, hi);
    const list = (x) => Array.isArray(x) && x.length > 0;
    for (const key in modes) check(Object.hasOwn(modes[key], c[key].mode), "分布配置无效 " + key);
    check(c.version === 1 && int(c.seed, 0, 4294967295), "版本或随机种子无效");
    check(
      int(c.count, 0, 10000000) && num(c.duration_s, 0, 1e7) && Boolean(c.count) !== Boolean(c.duration_s),
      "请求数或时长必须且只能有一项大于 0",
    );
    check(num(a.qps, 1e-6, 1e6) && num(a.cv, 0.01, 20), "QPS 必须为正，CV 范围 0.01 至 20");
    check(num(a.period_s, 0.001, 1e7) && int(a.batch, 1, 1e7), "周期或批大小无效");
    if (["burst", "periodic"].includes(a.mode)) check(num(a.peak, a.qps, 1e6), "峰值 QPS 不能低于基础 QPS");
    if (a.mode === "burst") check(num(a.burst_s, 0.001, a.period_s), "突发时长不能超过周期");
    if (a.mode === "piecewise")
      check(
        list(a.segments) &&
          a.segments.every((r) => list(r) && r.length === 2 && num(r[0], 0.001, 1e7) && num(r[1], 0, 1e6)) &&
          a.segments.some((r) => r[1]),
        "分段需要 [秒数, QPS]，不能全为零流量",
      );
    if (a.mode === "empirical")
      check(
        list(a.timestamps_ms) &&
          a.timestamps_ms.length >= c.count &&
          a.timestamps_ms.every((t, i, arr) => num(t) && (!i || t >= arr[i - 1])),
        "时间戳样本需按毫秒递增且数量充足",
      );
    const alignable = (x, y) => Math.ceil(x / l.align) <= Math.floor(y / l.align);
    check(
      int(l.min, 1, 1e7) && int(l.max, l.min, 1e7) && int(l.align, 1, l.max) && alignable(l.min, l.max),
      "长度区间内需至少包含一个可对齐的 L",
    );
    if (l.mode === "fixed")
      check(int(l.fixed, l.min, l.max) && l.fixed % l.align === 0, "固定长度须在范围内且对齐");
    if (["empirical", "sequence"].includes(l.mode))
      check(list(l.samples) && l.samples.every((x) => int(x, l.min, l.max)), "长度样本为空或超出 L 范围");
    check(
      num(l.center, 0.0001) && num(l.sd, 0.0001) && num(l.sigma, 0.0001, 10) && num(l.alpha, 0.001, 100),
      "长度分布参数无效",
    );
    check(
      num(l.split, 0, 1) && num(l.long_start, l.split, 1) && num(l.long_weight, 0, 1),
      "双峰比例应在 0 到 1 之间，短区间不能超过长区间",
    );
    for (const [obj, lo, hi] of [
      [l, l.min, l.max],
      [h, 0, 1],
    ])
      if (obj.mode === "histogram") {
        check(
          list(obj.bins) &&
            obj.bins.every(
              (r) =>
                list(r) &&
                r.length === 3 &&
                num(r[0], lo, hi) &&
                num(r[1], r[0], hi) &&
                num(r[2]) &&
                (obj !== l || alignable(r[0], r[1])),
            ) &&
            obj.bins.some((r) => r[2]),
          "检查分桶范围、每桶可对齐长度和非负权重",
        );
      }
    check(
      num(h.min, 0, 1) && num(h.max, h.min, 1) && [h.fixed, h.zero, h.high_weight].every((x) => num(x, 0, 1)),
      "命中率配置须在 0 到 1 之间",
    );
    check(num(h.alpha, 0.05, 1000) && num(h.beta, 0.05, 1000), "Beta 参数范围 0.05 至 1000");
    check(int(h.block, 1, 1e7) && int(h.min_new, 0, l.min), "Block 必须为正数，保留的最少新增量不能超过最短 L");
    if (h.mode === "sequence")
      check(list(h.values) && h.values.every((x) => num(x, 0, 1)), "命中率序列必须为 0 到 1 之间的数");
    if (h.mode === "history") check(k.mode === "session", "复用上一轮须配合多轮会话");
    if (h.mode === "fixed_q") check(int(h.q, h.min_new, l.min), "固定 Q 应在最少新增量和最短 L 之间");
    if (h.mode === "conditional")
      check(
        list(h.matrix) &&
          h.matrix.every(
            (r, i, rs) =>
              list(r) &&
              r.length === 6 &&
              r.slice(1).every((x) => num(x)) &&
              r.slice(1).some(Boolean) &&
              (i === rs.length - 1 ? r[0] === null : int(r[0], (i ? rs[i - 1][0] : 0) + 1, 1e10)),
          ),
        "条件分布每行需要递增的 L 上限和 5 个非负权重，末行上限为 null",
      );
    check(
      int(k.pool_size, 1, 1e5) &&
        num(k.zipf, 0, 10) &&
        num(k.reuse, 0, 1) &&
        num(k.gap_ms) &&
        int(k.turns, 1, 1024) &&
        typeof k.grow === "boolean",
      "前缀池或会话参数无效",
    );
    check(
      int(tok.min, 0, 2147483646) && int(tok.max, tok.min + 1, 2147483647),
      "Token ID 范围需至少包含两个非负整数",
    );
  }
  function mix(x) {
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return (x ^ (x >>> 16)) >>> 0;
  }
  class RNG {
    constructor(seed, stream) {
      this.s = mix(seed ^ Math.imul(stream, 0x9e3779b9)) || 1;
    }
    rand() {
      let s = this.s;
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      this.s = s >>> 0;
      return (this.s + 0.5) / 4294967296;
    }
    uniform(x, y) {
      return x + this.rand() * (y - x);
    }
    normal() {
      return Math.sqrt(-2 * Math.log(this.rand())) * Math.cos(2 * Math.PI * this.rand());
    }
    gamma(shape) {
      if (shape < 1) return this.gamma(1 + shape) * this.rand() ** (1 / shape);
      const d = shape - 1 / 3;
      for (;;) {
        const x = this.normal();
        let v = 1 + x / Math.sqrt(9 * d);
        if (v <= 0) continue;
        v = v ** 3;
        if (Math.log(this.rand()) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
      }
    }
    weighted(weights) {
      let x = this.rand() * weights.reduce((a, b) => a + b, 0);
      for (let i = 0; i < weights.length; i++) if ((x -= weights[i]) < 0) return i;
      return weights.length - 1;
    }
  }
  function bsearch(xs, x, right = false) {
    let l = 0,
      r = xs.length;
    while (l < r) {
      const m = (l + r) >>> 1;
      if (xs[m] < x || (right && xs[m] === x)) l = m + 1;
      else r = m;
    }
    return Math.min(l, xs.length - 1);
  }
  function* arrivals(c) {
    const a = c.arrival,
      { mode, qps } = a,
      rng = new RNG(c.seed, 1);
    if (mode === "empirical") {
      yield* a.timestamps_ms;
      return;
    }
    if (["burst", "periodic", "piecewise"].includes(mode)) {
      const stages =
        mode === "burst"
          ? [
              [a.burst_s, a.peak],
              [a.period_s - a.burst_s, qps],
            ]
          : mode === "periodic"
            ? Array.from({ length: 128 }, (_, i) => [
                a.period_s / 128,
                qps + ((a.peak - qps) * (1 - Math.cos((2 * Math.PI * (i + 0.5)) / 128))) / 2,
              ])
            : a.segments;
      const ends = [],
        starts = [];
      let seconds = 0,
        mass = 0,
        hazard = 0;
      for (const [dt, rate] of stages) {
        if (rate * dt > 0) {
          starts.push([seconds, mass, rate]);
          mass += dt * rate;
          ends.push(mass);
        }
        seconds += dt;
      }
      while (true) {
        hazard -= Math.log(rng.rand());
        const pos = hazard % mass,
          cycle = Math.floor(hazard / mass);
        const [start, prior, rate] = starts[bsearch(ends, pos, true)];
        yield (cycle * seconds + start + (pos - prior) / rate) * 1000;
      }
    }
    const shape = 1 / a.cv ** 2;
    let time = 0;
    for (let i = 0; ; i++) {
      if (mode === "constant") time = i / qps;
      else if (mode === "batch") time = Math.floor(i / a.batch) * a.period_s;
      else if (mode === "poisson") time -= Math.log(rng.rand()) / qps;
      else time += rng.gamma(shape) / shape / qps;
      yield time * 1000;
    }
  }
  function sampleL(l, r, i) {
    let { min: lo, max: hi, align: step, mode: m } = l,
      x;
    if (m === "histogram") [lo, hi] = l.bins[r.weighted(l.bins.map((b) => b[2]))];
    const low = Math.ceil(lo / step) * step,
      high = Math.floor(hi / step) * step;
    switch (m) {
      case "fixed":
        return l.fixed;
      case "uniform":
      case "histogram":
        return low + Math.floor(r.rand() * ((high - low) / step + 1)) * step;
      case "empirical":
        x = l.samples[Math.floor(r.rand() * l.samples.length)];
        break;
      case "sequence":
        x = l.samples[i % l.samples.length];
        break;
      case "alternating":
        return i % 2 ? high : low;
      case "loguniform":
        x = Math.exp(r.uniform(Math.log(lo), Math.log(hi)));
        break;
      case "normal":
        x = l.center + l.sd * r.normal();
        break;
      case "lognormal":
        x = l.center * Math.exp(l.sigma * r.normal());
        break;
      case "pareto":
        x = lo / (1 - r.rand() * (1 - (lo / hi) ** l.alpha)) ** (1 / l.alpha);
        break;
      case "bimodal":
        x = lo + (hi - lo) * (r.rand() < l.long_weight ? r.uniform(l.long_start, 1) : r.uniform(0, l.split));
        break;
    }
    return Math.max(low, Math.min(high, Math.floor(x / step + 0.5) * step));
  }
  function sampleH(h, r, L, history, i) {
    const m = h.mode;
    let f;
    switch (m) {
      case "history":
        return history;
      case "fixed_q":
        return L - h.q;
      case "fixed":
        f = h.fixed;
        break;
      case "sequence":
        f = h.values[i % h.values.length];
        break;
      case "alternate":
        f = i % 2 ? h.max : 0;
        break;
      case "conditional": {
        const row = h.matrix.find((row) => row[0] === null || L <= row[0]);
        f = r.uniform(...bands[r.weighted(row.slice(1))]);
        break;
      }
      case "histogram":
        f = r.uniform(...h.bins[r.weighted(h.bins.map((b) => b[2]))]);
        break;
      case "bimodal":
        f = h.min + (h.max - h.min) * (r.rand() < h.high_weight ? r.uniform(0.8, 1) : r.uniform(0, 0.2));
        break;
      case "uniform":
        f = r.uniform(h.min, h.max);
        break;
      default: {
        if (m === "zero_beta" && r.rand() < h.zero) {
          f = 0;
          break;
        }
        const x = r.gamma(h.alpha),
          y = r.gamma(h.beta);
        f = h.min + (h.max - h.min) * (x / (x + y));
      }
    }
    return Math.floor(f * L + 1e-9);
  }
  const id = (n) => String(n).padStart(7, "0");
  function generate(c, limit = 100000) {
    validate(c);
    check(c.count <= limit, "网页预览最多 10 万条。可导出配置，用 Python 流式生成全部请求。");
    const { length: l, hit: h, cache: k } = c;
    const [rl, rh, rk] = [2, 3, 4].map((s) => new RNG(c.seed, s));
    const weights = [],
      pending = [],
      ready = [],
      rows = [],
      pool = new Map();
    let total = 0,
      head = 0;
    if (k.mode === "pool") for (let n = 1; n <= k.pool_size; n++) weights.push((total += n ** -k.zipf));
    for (const raw of arrivals(c)) {
      const i = rows.length,
        t = Math.floor(raw * 1000 + 0.5) / 1000;
      if ((c.count && i >= c.count) || (c.duration_s && t >= c.duration_s * 1000)) break;
      check(i < limit, "预览超过 10 万条，请降低时长或导出配置后使用 Python");
      let L = sampleL(l, rl, i),
        sid = null,
        parent = null,
        pid = null,
        turn = 1,
        hist = 0;
      if (k.mode === "session") {
        while (head < pending.length && pending[head][0] + k.gap_ms <= t) ready.push(pending[head++]);
        sid = i + 1;
        if (ready.length && rk.rand() < k.reuse) {
          const j = Math.floor(rk.rand() * ready.length);
          [, sid, turn, hist, parent] = ready[j];
          turn++;
          ready[j] = ready[ready.length - 1];
          ready.pop();
          if (k.grow) L = Math.min(Math.floor(l.max / l.align) * l.align, hist + L);
        }
        if (turn < k.turns) pending.push([t, sid, turn, L, i + 1]);
      }
      const asked = sampleH(h, rh, L, hist, i);
      const H = Math.floor(Math.min(asked, L - h.min_new, k.mode === "session" ? hist : L) / h.block) * h.block;
      if (k.mode === "pool" && H) {
        pid = 1 + bsearch(weights, rk.rand() * total);
        pool.set(pid, Math.max(pool.get(pid) || 0, H));
      }
      rows.push({
        request_id: "req_" + id(i + 1),
        arrival_ms: t,
        input_length: L,
        requested_hit_length: asked,
        target_hit_length: H,
        target_hit_ratio: Math.floor((H / L) * 1e8 + 0.5) / 1e8,
        prefill_length: L - H,
        session_id: sid,
        turn_id: sid ? turn : null,
        parent_index: parent,
        prefix_id: pid,
        scenario: c.preset,
      });
    }
    check(rows.length, "给定时间内没有请求，请提高 QPS、延长窗口或改变种子");
    const stats = summarize(c, rows, pool);
    return { rows, stats, pool };
  }
  function summarize(c, rows, pool) {
    const sum = (a) => a.reduce((x, y) => x + y, 0),
      seconds = new Map();
    for (const r of rows) {
      const i = Math.floor(r.arrival_ms / 1000);
      seconds.set(i, (seconds.get(i) || 0) + 1);
    }
    const last = rows.at(-1).arrival_ms,
      N = rows.length,
      window = c.duration_s || Math.floor(last / 1000) + 1;
    const L = rows.map((r) => r.input_length),
      Q = rows.map((r) => r.prefill_length),
      total = sum(L),
      hit = total - sum(Q);
    function quant(xs) {
      xs.sort((a, b) => a - b);
      return Object.fromEntries([50, 95, 99].map((p) => ["p" + p, xs[Math.ceil((N * p) / 100) - 1]]));
    }
    return {
      requests: N,
      last_arrival_ms: last,
      window_s: window,
      avg_qps: N / window,
      peak_in_1s: [...seconds.values()].reduce((a, b) => Math.max(a, b), 0),
      input_tokens: total,
      target_hit_tokens: hit,
      prefill_tokens: total - hit,
      request_hit_rate: rows.filter((r) => r.target_hit_length > 0).length / N,
      token_hit_rate: hit / total,
      input_length: quant(L),
      prefill_length: quant(Q),
      prefix_count: pool.size,
      prefix_tokens: sum([...pool.values()]),
      seed: c.seed,
      scenario: c.preset,
      cache_mode: c.cache.mode,
    };
  }
  function partsFor(c, row, index, live) {
    let h = c.cache.mode === "target" ? 0 : row.target_hit_length;
    const parts = [];
    if (row.prefix_id) parts.push([-row.prefix_id, h]);
    else if (row.parent_index) {
      let rem = h;
      for (const [src, n] of live.get(row.parent_index)) {
        if (!rem) break;
        parts.push([src, Math.min(n, rem)]);
        rem -= Math.min(n, rem);
      }
      live.delete(row.parent_index);
    }
    if (row.input_length > h) parts.push([index, row.input_length - h]);
    if (c.cache.mode === "session" && row.turn_id < c.cache.turns) live.set(index, parts);
    return parts;
  }
  function tokens(c, parts) {
    const lo = c.tokens.min,
      span = c.tokens.max - lo + 1,
      half = Math.floor(span / 2);
    const base = mix(c.seed ^ 0x6a09e667),
      out = [];
    for (const [src, len] of parts) {
      if (!len) continue;
      const width = src < 0 ? half : span;
      out.push(lo + (src < 0 ? (base - src - 1) % half : half + ((base + src - 1) % (span - half))));
      let s = mix(base ^ src) || 1;
      for (let j = 1; j < len; j++) {
        s = (Math.imul(1664525, s) + 1013904223) >>> 0;
        // Multiply as two 16-bit limbs to preserve the integer high word for large vocabularies.
        out.push(lo + Math.floor(((s >>> 16) * width + Math.floor(((s & 65535) * width) / 65536)) / 65536));
      }
    }
    return out;
  }
  function* traceLines(c, data, prefixes = false) {
    const live = new Map();
    if (prefixes) {
      for (const [pid, len] of [...data.pool].sort((a, b) => a[0] - b[0]))
        yield (
          JSON.stringify({
            request_id: "prefix_" + id(pid),
            arrival_ms: 0,
            token_ids: tokens(c, [[-pid, len]]),
          }) + "\n"
        );
    } else {
      for (const [i, r] of data.rows.entries()) {
        const { request_id, arrival_ms } = r;
        yield (
          JSON.stringify({ request_id, arrival_ms, token_ids: tokens(c, partsFor(c, r, i + 1, live)) }) + "\n"
        );
      }
    }
  }
  root.Engine = { modes, configFor, validate, generate, traceLines, bands };
})(globalThis);
