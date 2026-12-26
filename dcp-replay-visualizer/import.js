/* Validate local replay logs before passing them to the original ReplayModel. */
(function (global) {
  "use strict";
  const M = global.ReplayModel;
  const widths = [1, 2, 4, 8];
  const validId = x => (typeof x === "string" && x.trim() !== "") || Number.isSafeInteger(x);
  const number = x => typeof x === "number" && Number.isFinite(x) && x >= 0;
  const integer = x => number(x) && Number.isInteger(x);
  const object = x => x && typeof x === "object" && !Array.isArray(x);
  function check(ok, where, message) {
    if (!ok) throw new Error(where + " · " + message);
  }
  function fields(row, where, names, test = number) {
    for (const key of names.split(" ")) check(test(row[key]), where, key + " 缺失或格式错误");
  }
  function traceIds(file) {
    const ids = new Set();
    file.rows.forEach((r, i) => {
      const at = file.name + " 第 " + (i + 1) + " 条请求";
      const id = r.id ?? r.request_id;
      check(validId(id), at, "request_id / id 缺失或格式错误");
      check(!ids.has(String(id)), at, "重复的请求 " + id);
      ids.add(String(id));
      fields(r, at, "arrival_ms");
      check(r.length == null ? Array.isArray(r.token_ids) : integer(r.length), at, "需要 token_ids 数组或有效的 length");
      if (r.token_ids != null && r.length != null) check(Array.isArray(r.token_ids) && r.token_ids.length === r.length, at, "length 与 token_ids 长度不一致");
    });
    return ids;
  }
  function readRun({rows, name}, ids) {
    const summaries = rows.filter(r => r.event === "summary");
    check(summaries.length === 1, name, "需要且只能有一条 summary 事件");
    const summary = summaries[0];
    check(typeof summary.digest === "string" && summary.digest.trim(), name, "缺少有效的 summary.digest");
    const inits = rows.filter(r => r.event === "init");
    check(inits.length > 0 && inits.every(r => object(r.limits)), name, "缺少 init 事件或 init.limits");
    for (const k of ["elapsed_s", "input_tokens_per_s"]) if (k in summary) fields(summary, name + " summary", k);
    if (summary.window != null) fields(summary, name + " summary", "window", integer);
    if (summary.ttft_ms != null) fields(summary.ttft_ms, name + " summary.ttft_ms", "p50 p95");
    const plans = new Map(), seen = new Set(), receiptSets = new Map(), drainSets = new Map();
    for (const row of rows) {
      check(typeof row.event === "string", name, "run 中存在缺少 event 的记录");
      if (row.event !== "plan") continue;
      const where = name + " plan E" + (row.epoch ?? "?");
      fields(row, where, "epoch", integer);
      fields(row, where, "dispatch_ns");
      fields(row, where, "previous width", w => widths.includes(w));
      check(!plans.has(row.epoch), where, "epoch 重复");
      check(Array.isArray(row.groups) && row.groups.length === 8 / row.width && row.groups.every(Array.isArray),
        where, "groups 需要包含 " + (8 / row.width) + " 个数组，空组请用 []");
      for (const id of row.groups.flat()) {
        check(validId(id) && ids.has(String(id)), where, "groups 含 trace 中不存在的请求 " + id);
        check(!seen.has(String(id)), where, "请求被重复调度 " + id);
        seen.add(String(id));
      }
      plans.set(row.epoch, row);
      receiptSets.set(row.epoch, new Set());
      drainSets.set(row.epoch, new Set());
    }
    check(plans.size, name, "缺少 plan 事件");
    const policy = String(summary.policy || "").toLowerCase();
    const key = ["dcp", "dynamic", "length", "cost"].includes(policy) ? "dcp" :
      M.inferStrategyKey(rows, name);
    check(key, name, "无法识别策略，请检查文件名及 summary.policy / widths");
    const fixed = M.META_BY_KEY[key].width;
    if (fixed) check([...plans.values()].every(p => p.width === fixed), name, "策略名与 plan.width 不一致");
    let origin;
    for (const r of rows) {
      if (!["receipt", "drain"].includes(r.event)) continue;
      const where = name + " " + r.event + " E" + (r.epoch ?? "?") + " R" + (r.rank ?? "?");
      const plan = plans.get(r.epoch);
      check(plan, where, "缺少对应的 plan.epoch");
      check(integer(r.rank) && r.rank < 8, where, "rank 必须为 0–7");
      const ranks = (r.event === "receipt" ? receiptSets : drainSets).get(r.epoch);
      check(!ranks.has(r.rank), where, "rank 重复");
      ranks.add(r.rank);
      if (r.event === "drain") {
        fields(r, where, "done_ns");
        check(r.done_ns >= plan.dispatch_ns, where, "done_ns 早于 dispatch_ns");
        continue;
      }
      fields(r, where, "ready_ns origin_ns");
      origin ??= r.origin_ns;
      check(r.origin_ns === origin && r.ready_ns >= plan.dispatch_ns, where, "origin_ns 不一致或 ready_ns 早于 dispatch_ns");
      fields(r, where, "rows width lane total_q mirror_rows gathers", integer);
      for (const k of ["executed_cp", "context_index"]) check(r[k] === null || integer(r[k]), where, k + " 应为非负整数或 null");
      check(r.width === plan.width && r.lane === r.rank % r.width, where, "width / lane 与 plan 分组不符");
      check(Array.isArray(r.tokens), where, "tokens 必须是数组");
      check(r.lane === 0 || !r.tokens.length, where, "follower 不应包含独立输出 token");
      for (const tok of r.tokens) {
        check(object(tok) && validId(tok.request_id) && plan.groups[r.rank / r.width].some(id => String(id) === String(tok.request_id)), where, "tokens.request_id 与 groups 不匹配");
        fields(tok, where + " tokens", "token_id", integer);
        fields(tok, where + " tokens", "ttft_ms");
      }
    }
    let previousTime = -Infinity;
    for (const [ep, p] of [...plans].sort((a,b) => a[0]-b[0])) {
      const where = name + " E" + ep;
      check(p.dispatch_ns >= previousTime, where, "dispatch_ns 顺序错误");
      previousTime = p.dispatch_ns;
      const missing = Array.from({length:8}, (_,i) => i).filter(i => !receiptSets.get(ep).has(i));
      check(!missing.length, where, "缺少 receipt，rank " + missing.join(", "));
      check(drainSets.get(ep).size, where, "缺少 drain 事件");
    }
    return { key, filename:name, events:rows, digest:summary.digest };
  }

  function parse(files) {
    check(files.length === 6, "已选择 " + files.length + " 个文件", "请同时选择 1 份 trace 和 5 份 run，共 6 个 JSONL 文件");
    const parsed = files.map(({name, text}) => {
      let rows;
      try { rows = M.parseJsonl(text); }
      catch (e) { throw new Error(name + " · " + e.message); }
      check(rows.length && rows.every(object), name, "文件为空或包含非对象记录");
      return { name, rows, run: rows.some(row => "event" in row) };
    });
    const traces = parsed.filter(f => !f.run);
    check(traces.length === 1, "文件组合错误", "需要 1 份 trace，其余 5 份 run 必须包含 event 字段");
    const ids = traceIds(traces[0]);
    const runs = parsed.filter(f => f.run).map(file => readRun(file, ids));
    const missing = M.STRATEGY_META.filter(s => !runs.some(run => run.key === s.key));
    check(!missing.length, "检测到重复策略", "缺少 " + missing.map(s => s.short).join("、"));
    check(new Set(runs.map(r => r.digest)).size === 1, "summary.digest 不一致", "请选取同一次实验的 5 份 run");
    return { name: traces[0].name, trace: traces[0].rows, runs };
  }
  global.ReplayImport = { parse };
})(typeof window === "undefined" ? globalThis : window);
