/* Pure data/model layer for the Dynamic CP replay visualizer.
 * Works in browser (window.ReplayModel) and Node (module.exports) for tests.
 */
(function (global) {
  "use strict";

  const STRATEGY_META = [
    { key: "fixed_cp1", name: "fixed CP1", short: "CP1", width: 1, color: "#22d3ee", color2: "#0891b2" },
    { key: "fixed_cp2", name: "fixed CP2", short: "CP2", width: 2, color: "#a78bfa", color2: "#7c3aed" },
    { key: "fixed_cp4", name: "fixed CP4", short: "CP4", width: 4, color: "#f472b6", color2: "#db2777" },
    { key: "fixed_cp8", name: "fixed CP8", short: "CP8", width: 8, color: "#a3e635", color2: "#65a30d" },
    { key: "dcp", name: "DCP 动态 CP", short: "DCP", width: 0, color: "#fb923c", color2: "#ea580c" },
  ];
  const META_BY_KEY = Object.fromEntries(STRATEGY_META.map((m) => [m.key, m]));

  function toArray(x) {
    if (Array.isArray(x)) return x;
    if (x && typeof x === "object") return Object.values(x);
    return [];
  }

  function num(x, fallback = 0) {
    const v = Number(x);
    return Number.isFinite(v) ? v : fallback;
  }

  function buildTrace(rawTrace) {
    const rows = toArray(rawTrace);
    const requests = rows.map((r, i) => {
      const id = String(r.id ?? r.request_id);
      const length = Number.isFinite(Number(r.length))
        ? Number(r.length)
        : Array.isArray(r.token_ids)
          ? r.token_ids.length
          : 0;
      return {
        id,
        length,
        arrival_ms: num(r.arrival_ms, 0),
        order: Number.isFinite(Number(r.order)) ? Number(r.order) : i,
      };
    });
    const sorted = [...requests].sort((a, b) => a.arrival_ms - b.arrival_ms || a.order - b.order);
    const byId = new Map(requests.map((r) => [r.id, r]));
    return {
      requests,
      sorted,
      byId,
      totalRequests: requests.length,
      totalTokens: requests.reduce((s, r) => s + r.length, 0),
      maxArrivalMs: sorted.length ? sorted[sorted.length - 1].arrival_ms : 0,
    };
  }

  function findSummary(events) {
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].event === "summary") return events[i];
    }
    return null;
  }

  function inferStrategyKey(events, filename = "") {
    const fn = String(filename).toLowerCase();
    const summary = findSummary(events);
    const widths = summary && Array.isArray(summary.widths) ? summary.widths : [];
    const policy = summary ? String(summary.policy || "").toLowerCase() : "";
    const fnFixed = fn.match(/fixed(?:[_\s-]?cp)?[_\s-]?([1248])/);
    if (fnFixed) return "fixed_cp" + fnFixed[1];
    if (/dcp|dynamic/.test(fn)) return "dcp";
    if ((policy === "fixed" || policy === "static") && widths.length === 1 && [1, 2, 4, 8].includes(Number(widths[0]))) {
      return "fixed_cp" + Number(widths[0]);
    }
    const epochWidths = new Set(events.filter((e) => e.event === "plan").map((e) => Number(e.width)));
    if (epochWidths.size === 1 && [1, 2, 4, 8].includes([...epochWidths][0])) {
      return "fixed_cp" + [...epochWidths][0];
    }
    if (policy === "length" || policy === "cost" || epochWidths.size > 1) return "dcp";
    return null;
  }

  function buildStrategy(events, key, meta) {
    const ev = toArray(events);
    const summary = findSummary(ev) || {};
    const init = ev.find((e) => e.event === "init") || null;
    const plans = new Map();
    const receiptsByEpoch = new Map();
    const drainsByEpoch = new Map();
    let originNs = null;
    for (const row of ev) {
      if (row.event === "plan") plans.set(Number(row.epoch), row);
      else if (row.event === "receipt") {
        const ep = Number(row.epoch);
        if (!receiptsByEpoch.has(ep)) receiptsByEpoch.set(ep, new Map());
        receiptsByEpoch.get(ep).set(Number(row.rank), row);
        if (originNs == null && Number.isFinite(Number(row.origin_ns))) originNs = Number(row.origin_ns);
      } else if (row.event === "drain") {
        const ep = Number(row.epoch);
        const done = Number(row.done_ns);
        if (Number.isFinite(done)) drainsByEpoch.set(ep, Math.max(drainsByEpoch.get(ep) ?? -Infinity, done));
      }
    }
    if (originNs == null) {
      const times = [];
      for (const row of ev) {
        if (row.event === "plan" && Number.isFinite(Number(row.dispatch_ns))) times.push(Number(row.dispatch_ns));
        if (row.event === "receipt" && Number.isFinite(Number(row.ready_ns))) times.push(Number(row.ready_ns));
        if (row.event === "drain" && Number.isFinite(Number(row.done_ns))) times.push(Number(row.done_ns));
      }
      originNs = times.length ? Math.min(...times) : 0;
    }

    const epochNumbers = [...plans.keys()].sort((a, b) => a - b);
    const epochs = epochNumbers.map((epochNum, idx) => {
      const plan = plans.get(epochNum);
      const width = Number(plan.width);
      const previous = Number(plan.previous ?? width);
      const groups = (plan.groups || []).map((g) => Array.isArray(g) ? g.map((x) => String(x)) : []);
      const keys = groups.flat();
      const dispatchNs = Number(plan.dispatch_ns ?? originNs);
      const dispatchMs = (dispatchNs - originNs) / 1e6;
      const receiptsMap = receiptsByEpoch.get(epochNum) || new Map();
      const receipts = {};
      let maxReadyNs = dispatchNs;
      for (const [rank, r] of receiptsMap.entries()) {
        const readyNs = Number(r.ready_ns ?? dispatchNs);
        maxReadyNs = Math.max(maxReadyNs, readyNs);
        const tokens = (r.tokens || []).map((t) => ({
          request_id: String(t.request_id),
          token_id: t.token_id,
          finish_reason: t.finish_reason,
          ttft_ms: num(t.ttft_ms, 0),
        }));
        receipts[rank] = {
          rank,
          width: Number(r.width ?? width),
          rows: num(r.rows, 0),
          tokens,
          ready_ns: readyNs,
          ready_ms: (readyNs - originNs) / 1e6,
          executed_cp: r.executed_cp == null ? null : Number(r.executed_cp),
          lane: r.lane == null ? null : Number(r.lane),
          total_q: num(r.total_q, 0),
          mirror_rows: num(r.mirror_rows, 0),
          context_index: r.context_index == null ? null : Number(r.context_index),
          gathers: num(r.gathers, 0),
        };
      }
      let drainNs = drainsByEpoch.get(epochNum);
      if (!Number.isFinite(drainNs)) drainNs = maxReadyNs;
      const drainMs = (drainNs - originNs) / 1e6;
      const receiptsArr = Object.values(receipts).sort((a, b) => a.rank - b.rank);
      return {
        epoch: epochNum,
        epochIndex: idx,
        previous,
        width,
        groups,
        keys,
        tokens: keys.reduce((s, k) => s + ((summaryTraceLengthCache.get(k)) || 0), 0),
        transition: previous !== width,
        dispatch_ns: dispatchNs,
        drain_ns: drainNs,
        dispatch_ms: dispatchMs,
        drain_ms: Math.max(drainMs, dispatchMs + 0.001),
        receipts,
        receiptsArr,
        ready_ms: (maxReadyNs - originNs) / 1e6,
      };
    });

    const servedBy = new Map();
    const outputs = new Map();
    for (const epoch of epochs) {
      epoch.groups.forEach((group, groupIndex) => {
        group.forEach((reqId) => {
          servedBy.set(reqId, {
            epoch: epoch.epoch,
            width: epoch.width,
            group: groupIndex,
            leaderRank: groupIndex * epoch.width,
          });
        });
      });
      for (const r of epoch.receiptsArr) {
        for (const tok of r.tokens) {
          outputs.set(tok.request_id, {
            ...tok,
            epoch: epoch.epoch,
            width: epoch.width,
            rank: r.rank,
          });
        }
      }
    }

    const lastEpoch = epochs.length ? epochs[epochs.length - 1] : null;
    const maxMs = Math.max(
      lastEpoch ? lastEpoch.drain_ms : 0,
      ...epochs.map((e) => e.ready_ms),
      num(summary.elapsed_s, 0) * 1000
    );
    return {
      key,
      name: meta.name,
      short: meta.short,
      color: meta.color,
      color2: meta.color2,
      summary,
      init,
      limits: init && init.limits ? init.limits : null,
      origin_ns: originNs,
      epochs,
      servedBy,
      outputs,
      totalEpochs: epochs.length,
      totalTokens: epochs.reduce((s, e) => s + e.tokens, 0),
      max_ms: maxMs,
      widthCounts: epochs.reduce((acc, e) => {
        const k = String(e.width);
        acc[k] = (acc[k] || 0) + 1;
        return acc;
      }, {}),
      transitions: epochs.reduce((s, e) => s + (e.transition ? 1 : 0), 0),
    };
  }

  // populated by buildBundle before buildStrategy uses lengths
  let summaryTraceLengthCache = new Map();

  function buildBundle(raw) {
    const trace = buildTrace(raw.trace);
    summaryTraceLengthCache = new Map(trace.requests.map((r) => [r.id, r.length]));
    const runs = raw.runs || {};
    const strategies = [];
    const warnings = [];
    const entries = Array.isArray(runs)
      ? runs.map((r) => ({ key: r.key || inferStrategyKey(r.events, r.filename || ""), events: r.events, filename: r.filename }))
      : Object.entries(runs).map(([key, val]) => ({
          key,
          events: Array.isArray(val) ? val : (val.events || []),
          filename: val && val.filename,
        }));
    const seen = new Set();
    for (const entry of entries) {
      const meta = META_BY_KEY[entry.key];
      if (!meta || seen.has(entry.key)) continue;
      seen.add(entry.key);
      const strategy = buildStrategy(entry.events, entry.key, meta);
      strategies.push(strategy);
    }
    strategies.sort((a, b) => STRATEGY_META.findIndex((m) => m.key === a.key) - STRATEGY_META.findIndex((m) => m.key === b.key));
    const digests = new Set(strategies.map((s) => s.summary && s.summary.digest).filter(Boolean));
    if (digests.size > 1) warnings.push("5 个策略的 summary.digest 不一致，可能不是同一条 trace");
    const maxMs = Math.max(trace.maxArrivalMs, ...strategies.map((s) => s.max_ms));
    const stepTimes = [];
    stepTimes.push(0, maxMs);
    for (const s of strategies) {
      for (const e of s.epochs) {
        stepTimes.push(e.dispatch_ms, e.drain_ms);
      }
    }
    const sortedSteps = [...new Set(stepTimes.map((x) => Math.max(0, Math.round(x * 1000) / 1000)))].sort((a, b) => a - b);
    return {
      name: raw.name || "Dynamic CP replay",
      trace,
      strategies,
      warnings,
      maxMs,
      stepTimes: sortedSteps,
      missingStrategies: STRATEGY_META.filter((m) => !seen.has(m.key)).map((m) => m.name),
    };
  }

  function findActiveEpoch(strategy, t) {
    // Epochs are sequential; tolerate tiny overlaps by selecting the last active one.
    let active = null;
    for (const epoch of strategy.epochs) {
      if (epoch.dispatch_ms <= t + 1e-6 && t < epoch.drain_ms - 1e-9) active = epoch;
    }
    return active;
  }

  function stateAt(strategy, trace, t) {
    const epochIntervals = strategy.epochs;
    const activeEpoch = findActiveEpoch(strategy, t);
    const completedEpochs = epochIntervals.filter((e) => e.drain_ms <= t + 1e-9);
    const startedEpochs = epochIntervals.filter((e) => e.dispatch_ms <= t + 1e-6);
    const doneSet = new Set();
    for (const e of completedEpochs) for (const k of e.keys) doneSet.add(k);
    const activeKeys = new Set(activeEpoch ? activeEpoch.keys : []);
    const latestCompleted = completedEpochs.length ? completedEpochs[completedEpochs.length - 1] : null;
    const latestStarted = startedEpochs.length ? startedEpochs[startedEpochs.length - 1] : null;
    let phase;
    if (!epochIntervals.length) phase = "empty";
    else if (t + 1e-6 < epochIntervals[0].dispatch_ms) phase = "before";
    else if (activeEpoch) phase = "active";
    else if (completedEpochs.length === epochIntervals.length) phase = "finished";
    else phase = "gap";
    const displayEpoch = activeEpoch || latestCompleted || null;
    const waiting = [];
    const future = [];
    const current = [];
    const done = [];
    for (const req of trace.sorted) {
      if (doneSet.has(req.id)) done.push(req);
      else if (activeKeys.has(req.id)) current.push(req);
      else if (req.arrival_ms <= t + 1e-9) waiting.push(req);
      else future.push(req);
    }
    const windowSize = Number(strategy.summary && strategy.summary.window) || null;
    const currentSet = activeKeys;
    let activeRanks = 0;
    if (activeEpoch) {
      const nonempty = activeEpoch.groups.filter((g) => g.length > 0).length;
      activeRanks = nonempty * activeEpoch.width;
    }
    let epochFraction;
    if (!epochIntervals.length) epochFraction = 0;
    else if (activeEpoch) {
      const span = Math.max(activeEpoch.drain_ms - activeEpoch.dispatch_ms, 1e-6);
      const within = Math.min(1, Math.max(0, (t - activeEpoch.dispatch_ms) / span));
      epochFraction = (activeEpoch.epochIndex + within) / strategy.totalEpochs;
    } else if (completedEpochs.length === epochIntervals.length) epochFraction = 1;
    else epochFraction = completedEpochs.length / strategy.totalEpochs;
    return {
      t,
      phase,
      activeEpoch,
      latestCompleted,
      latestStarted,
      displayEpoch,
      completedEpochs,
      doneSet,
      activeKeys,
      currentSet,
      current,
      waiting,
      future,
      done,
      windowSize,
      activeRanks,
      epochFraction: Math.min(1, Math.max(0, epochFraction)),
      doneFraction: trace.totalRequests ? doneSet.size / trace.totalRequests : 0,
      epochLabel: displayEpoch ? `${displayEpoch.epoch}/${strategy.totalEpochs}` : `0/${strategy.totalEpochs}`,
      widthLabel: displayEpoch ? `CP${displayEpoch.width}` : "—",
    };
  }

  function parseJsonl(text) {
    const rows = [];
    const lines = String(text).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        rows.push(JSON.parse(line));
      } catch (err) {
        throw new Error(`JSONL 第 ${i + 1} 行解析失败: ${err.message}`);
      }
    }
    return rows;
  }

  function buildFromUploadedFiles(files) {
    // files: [{name, text}]
    let traceRows = null;
    const runEntries = [];
    for (const file of files) {
      const rows = parseJsonl(file.text);
      if (!rows.length) continue;
      const isRun = rows.some((r) => r && typeof r.event === "string");
      if (!isRun) {
        if (traceRows) throw new Error("选择了多份 trace 文件，请只保留一份 trace JSONL");
        traceRows = rows;
      } else {
        const key = inferStrategyKey(rows, file.name);
        if (!key) throw new Error(`无法识别策略（文件名: ${file.name}）；请包含 fixed1/fixed2/fixed4/fixed8/dcp 之一或 summary.policy`);
        runEntries.push({ key, events: rows, filename: file.name });
      }
    }
    if (!traceRows) throw new Error("没有找到 trace JSONL（缺少 event 字段的请求文件）");
    const keys = new Set(runEntries.map((r) => r.key));
    if (keys.size !== 5) {
      const missing = STRATEGY_META.filter((m) => !keys.has(m.key)).map((m) => m.name);
      throw new Error(`需要 5 个策略 run JSONL，缺少: ${missing.join(", ")}`);
    }
    return { trace: traceRows, runs: runEntries, name: `本地加载 (${files.map((f) => f.name).join(", ")})` };
  }

  const api = {
    STRATEGY_META,
    META_BY_KEY,
    buildTrace,
    buildStrategy,
    buildBundle,
    stateAt,
    inferStrategyKey,
    parseJsonl,
    buildFromUploadedFiles,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.ReplayModel = api;
})(typeof window !== "undefined" ? window : globalThis);
