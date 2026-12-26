/* Dynamic CP replay visualizer UI. Uses window.ReplayModel + window.REPLAY_DEFAULT_RAW. */
(function () {
  "use strict";

  const M = window.ReplayModel;
  const STRATEGY_META = M ? M.STRATEGY_META : [];
  const WIDTH_COLORS = { 1: "#22d3ee", 2: "#a78bfa", 4: "#f472b6", 8: "#a3e635" };
  const STATUS_LABEL = {
    future: "未到达",
    waiting: "等待中",
    current: "本轮拉取/计算中",
    done: "已完成",
  };
  const PHASE_LABEL = {
    empty: "无事件",
    before: "尚未开始",
    active: "运行中",
    gap: "等待下一轮",
    finished: "已完成",
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (value) => String(value == null ? "" : value)
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#039;");

  const state = {
    bundle: null,
    t: 0,
    playing: false,
    speed: 1,
    lastFrame: 0,
    raf: null,
    compact: false,
    pinned: null,
    epochSteps: [],
    cards: new Map(),
    lanes: new Map(),
    els: {},
    toastTimer: null,
  };

  function fmtSec(ms) { return (ms / 1000).toFixed(3); }
  function fmtMs(ms) { return `${Number(ms).toFixed(1)}ms`; }
  function fmtInt(n) { return Number(n).toLocaleString("en-US"); }
  function phaseClass(phase) { return phase === "active" ? "active" : phase === "finished" ? "finished" : phase === "before" || phase === "gap" ? "before" : ""; }
  function reqStatusClass(status) { return `status-${status}`; }

  function init() {
    state.els = {
      datasetLabel: $("#datasetLabel"),
      datasetStatus: $("#datasetStatus"),
      loadStatus: $("#loadStatus"),
      globalTimeLabel: $("#globalTimeLabel"),
      globalPercent: $("#globalPercent"),
      globalTotalLabel: $("#globalTotalLabel"),
      globalSlider: $("#globalSlider"),
      sliderMid: $("#sliderMid"),
      sliderEnd: $("#sliderEnd"),
      timelineLanes: $("#timelineLanes"),
      cards: $("#cards"),
      btnPlay: $("#btnPlay"),
      playIcon: $("#playIcon"),
      playLabel: $("#playLabel"),
      btnPrev: $("#btnPrev"),
      btnNext: $("#btnNext"),
      btnReset: $("#btnReset"),
      speedSelect: $("#speedSelect"),
      btnLoadFiles: $("#btnLoadFiles"),
      btnDefaultData: $("#btnDefaultData"),
      fileInput: $("#fileInput"),
      btnExpandAll: $("#btnExpandAll"),
      btnCollapseAll: $("#btnCollapseAll"),
      btnCompact: $("#btnCompact"),
      pinDrawer: $("#pinDrawer"),
      pinId: $("#pinId"),
      pinMeta: $("#pinMeta"),
      pinGrid: $("#pinGrid"),
      btnClosePin: $("#btnClosePin"),
      toast: $("#toast"),
      dropOverlay: $("#dropOverlay"),
    };
    bindTopControls();
    bindCardsEvents();
    bindKeyboardAndDrop();
    if (window.REPLAY_DEFAULT_RAW) {
      loadRaw(window.REPLAY_DEFAULT_RAW, "默认预置数据");
    } else {
      setLoadStatus("未找到 data_v2.js 默认数据，请点击「载入本地 JSONL」", "err");
      showToast("未找到默认回放数据；请先运行 build_data_bundle.py 或载入本地 JSONL", "error");
    }
  }

  function bindTopControls() {
    const e = state.els;
    e.btnPlay.addEventListener("click", togglePlay);
    e.btnReset.addEventListener("click", () => { pausePlayback(); setTime(0); });
    e.btnPrev.addEventListener("click", () => stepEpoch(-1));
    e.btnNext.addEventListener("click", () => stepEpoch(1));
    e.speedSelect.addEventListener("change", (ev) => { state.speed = Number(ev.target.value) || 1; });
    e.globalSlider.addEventListener("input", (ev) => {
      if (state.playing) pausePlayback();
      setTime(Number(ev.target.value));
    });
    e.btnLoadFiles.addEventListener("click", () => e.fileInput.click());
    e.fileInput.addEventListener("change", (ev) => {
      if (ev.target.files && ev.target.files.length) readFilesAndLoad(Array.from(ev.target.files));
      ev.target.value = "";
    });
    e.btnDefaultData.addEventListener("click", () => {
      if (!window.REPLAY_DEFAULT_RAW) { showToast("没有默认数据", "error"); return; }
      loadRaw(window.REPLAY_DEFAULT_RAW, "默认预置数据");
    });
    e.btnExpandAll.addEventListener("click", () => {
      state.compact = false;
      for (const st of state.cards.values()) {
        st.collapsed = false;
        st.sections.queue = true; st.sections.plan = true; st.sections.dp = true;
      }
      updateModeButtons();
      render(true);
    });
    e.btnCollapseAll.addEventListener("click", () => {
      state.compact = false;
      for (const st of state.cards.values()) st.collapsed = true;
      updateModeButtons();
      render(true);
    });
    e.btnCompact.addEventListener("click", () => {
      state.compact = !state.compact;
      if (state.compact) {
        for (const st of state.cards.values()) { st.collapsed = false; st.eventOpen = false; }
      }
      updateModeButtons();
      render(true);
      showToast(state.compact ? "关键模式：隐藏 future/done 队列与事件日志、折叠附加字段" : "已退出关键模式");
    });
    e.btnClosePin.addEventListener("click", () => { state.pinned = null; render(true); });
  }

  function updateModeButtons() {
    const e = state.els;
    if (e.btnCompact) e.btnCompact.classList.toggle("active", state.compact);
  }

  function bindCardsEvents() {
    state.els.cards.addEventListener("click", (ev) => {
      const reqBtn = ev.target.closest("[data-req]");
      if (reqBtn) {
        const id = reqBtn.getAttribute("data-req");
        state.pinned = state.pinned === id ? null : id;
        render(true);
        return;
      }
      const btn = ev.target.closest("button[data-act]");
      if (!btn) return;
      const key = btn.getAttribute("data-key");
      const card = key ? state.cards.get(key) : null;
      const act = btn.getAttribute("data-act");
      if (act === "toggle-card" && card) {
        card.collapsed = !card.collapsed;
        card.sig = null;
        render(true);
      } else if (act === "toggle-section" && card) {
        const section = btn.getAttribute("data-section");
        card.sections[section] = !card.sections[section];
        card.sig = null;
        render(true);
      } else if (act === "toggle-event" && card) {
        card.eventOpen = !card.eventOpen;
        card.sig = null;
        render(true);
      } else if (act === "jump" && btn.hasAttribute("data-time")) {
        pausePlayback();
        setTime(Number(btn.getAttribute("data-time")));
      }
    });
  }

  function bindKeyboardAndDrop() {
    document.addEventListener("keydown", (ev) => {
      const tag = (ev.target && ev.target.tagName) || "";
      if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
      if (ev.code === "Space") { ev.preventDefault(); togglePlay(); }
      else if (ev.key === "ArrowLeft") { ev.preventDefault(); pausePlayback(); stepEpoch(-1); }
      else if (ev.key === "ArrowRight") { ev.preventDefault(); pausePlayback(); stepEpoch(1); }
    });
    let dragDepth = 0;
    window.addEventListener("dragenter", (ev) => {
      if (!ev.dataTransfer || !Array.from(ev.dataTransfer.types || []).includes("Files")) return;
      dragDepth++;
      state.els.dropOverlay.classList.remove("hidden");
    });
    window.addEventListener("dragover", (ev) => {
      if (ev.dataTransfer && Array.from(ev.dataTransfer.types || []).includes("Files")) ev.preventDefault();
    });
    window.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) state.els.dropOverlay.classList.add("hidden");
    });
    window.addEventListener("drop", (ev) => {
      if (!ev.dataTransfer || !ev.dataTransfer.files || !ev.dataTransfer.files.length) return;
      ev.preventDefault();
      dragDepth = 0;
      state.els.dropOverlay.classList.add("hidden");
      readFilesAndLoad(Array.from(ev.dataTransfer.files));
    });
  }

  async function readFilesAndLoad(files) {
    setLoadStatus(`正在读取 ${files.length} 个文件…`);
    try {
      const entries = await Promise.all(files.map(async (file) => ({ name: file.name, text: await file.text() })));
      const raw = M.buildFromUploadedFiles(entries);
      loadRaw(raw, "本地 JSONL");
    } catch (err) {
      setLoadStatus(`载入失败：${err.message}`, "err");
      showToast(`载入失败：${err.message}`, "error");
    }
  }

  function loadRaw(raw, sourceLabel) {
    let bundle;
    try {
      bundle = M.buildBundle(raw);
    } catch (err) {
      setLoadStatus(`数据构建失败：${err.message}`, "err");
      showToast(`数据构建失败：${err.message}`, "error");
      return;
    }
    pausePlayback();
    state.bundle = bundle;
    state.bundle.name = raw.name || bundle.name;
    state.t = 0;
    state.pinned = null;
    state.compact = false;
    state.cards = new Map();
    state.lanes = new Map();
    state.epochSteps = buildEpochSteps(bundle);
    updateDatasetMeta(sourceLabel);
    buildTimelineLanes();
    buildCards();
    updateModeButtons();
    updateGlobalUI();
    render(true);
    const missing = bundle.missingStrategies || [];
    if (missing.length) setLoadStatus(`缺少策略：${missing.join(", ")}`, "warn");
    else if (bundle.warnings && bundle.warnings.length) setLoadStatus(bundle.warnings.join("；"), "warn");
    else setLoadStatus(`已载入 5 个策略 · ${sourceLabel}`, "ok");
  }

  function buildEpochSteps(bundle) {
    const times = [0, bundle.maxMs];
    for (const s of bundle.strategies) for (const ep of s.epochs) times.push(ep.dispatch_ms);
    return [...new Set(times.map((x) => Math.max(0, Math.round(x * 1000) / 1000)))].sort((a, b) => a - b);
  }

  function updateDatasetMeta(sourceLabel) {
    const b = state.bundle;
    const e = state.els;
    if (!b) return;
    e.datasetLabel.textContent = `${b.name}  ·  ${sourceLabel}`;
    const elapsed = b.maxMs / 1000;
    e.datasetStatus.textContent = `${b.trace.totalRequests} 请求 · ${fmtInt(b.trace.totalTokens)} tokens · 总时长 ${elapsed.toFixed(3)}s · 5 策略同步`;
    e.globalSlider.max = String(b.maxMs);
    e.globalSlider.value = "0";
    e.globalTotalLabel.textContent = `${elapsed.toFixed(3)} s`;
    e.sliderMid.textContent = `${(elapsed / 2).toFixed(2)}s`;
    e.sliderEnd.textContent = `${elapsed.toFixed(3)}s`;
  }

  function setLoadStatus(text, kind = "") {
    const el = state.els.loadStatus;
    if (!el) return;
    el.textContent = text;
    el.className = "status-pill" + (kind ? ` ${kind}` : "");
  }

  function showToast(text, kind = "") {
    const el = state.els.toast;
    if (!el) return;
    el.textContent = text;
    el.className = "toast" + (kind ? ` ${kind}` : "");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.add("hidden"), 3400);
  }

  /* ── cards skeleton ───────────────────────────────────── */
  function buildCards() {
    const container = state.els.cards;
    container.innerHTML = "";
    for (const strategy of state.bundle.strategies) {
      const meta = STRATEGY_META.find((m) => m.key === strategy.key) || strategy;
      const cardState = {
        collapsed: false,
        compact: false,
        eventOpen: false,
        sections: { queue: true, plan: true, dp: true },
        sig: null,
        refs: {},
        el: null,
      };
      const el = document.createElement("section");
      el.className = "strategy-card";
      el.dataset.key = strategy.key;
      el.style.setProperty("--accent", meta.color);
      el.style.setProperty("--accent-2", meta.color2 || meta.color);
      el.innerHTML = `
        <div class="card-head">
          <div class="head-left">
            <span class="strategy-badge">${esc(meta.short || strategy.short)}</span>
            <span class="strategy-name">${esc(strategy.name)}</span>
            <span class="phase-badge" data-ref="phase">—</span>
            <div class="head-chips" data-ref="headchips"></div>
          </div>
          <div class="head-right">
            <button class="btn btn-small" data-act="toggle-card" data-key="${esc(strategy.key)}"><span class="txt">收起</span> ▾</button>
          </div>
        </div>
        <div class="progress-wrap">
          <div class="own-progress">
            <div class="progress-line">
              <span data-ref="epochText"></span>
              <span data-ref="reqText"></span>
            </div>
            <div class="own-bar"><div class="own-bar-fill" data-ref="epochFill"></div><div data-ref="ticks"></div></div>
            <div class="req-progress"><div class="req-progress-fill" data-ref="reqFill"></div></div>
          </div>
        </div>
        <div class="card-body" data-ref="body"></div>`;
      const refs = {};
      el.querySelectorAll("[data-ref]").forEach((node) => { refs[node.getAttribute("data-ref")] = node; });
      cardState.refs = refs;
      cardState.el = el;
      cardState.ticksWrap = $(".own-bar", el);
      container.appendChild(el);
      state.cards.set(strategy.key, cardState);
      buildEpochTicks(strategy, cardState);
    }
  }

  function buildEpochTicks(strategy, cardState) {
    const wrap = cardState.ticksWrap;
    if (!wrap) return;
    wrap.querySelectorAll(".epoch-tick").forEach((n) => n.remove());
    const total = Math.max(1, strategy.totalEpochs);
    strategy.epochs.forEach((ep) => {
      const tick = document.createElement("button");
      tick.className = "epoch-tick" + (ep.transition ? " transition" : "");
      tick.style.left = `${(ep.epochIndex / total) * 100}%`;
      tick.title = `E${ep.epoch} CP${ep.previous}→${ep.width} @ ${fmtMs(ep.dispatch_ms)}`;
      tick.addEventListener("click", (ev) => {
        ev.stopPropagation();
        pausePlayback();
        setTime(ep.dispatch_ms + 0.001);
      });
      wrap.appendChild(tick);
    });
  }

  /* ── timeline lanes ────────────────────────────────────── */
  function buildTimelineLanes() {
    const container = state.els.timelineLanes;
    container.innerHTML = "";
    const b = state.bundle;
    const maxMs = Math.max(1, b.maxMs);
    for (const strategy of b.strategies) {
      const lane = document.createElement("div");
      lane.className = "timeline-lane";
      const label = document.createElement("div");
      label.className = "tl-label";
      label.textContent = strategy.short || strategy.name;
      const track = document.createElement("div");
      track.className = "tl-track";
      track.style.setProperty("--accent", strategy.color);
      for (const ep of strategy.epochs) {
        const tick = document.createElement("button");
        tick.className = "tl-tick" + (ep.transition ? " transition" : "");
        tick.style.left = `${Math.min(100, Math.max(0, (ep.dispatch_ms / maxMs) * 100))}%`;
        tick.style.setProperty("--accent", ep.transition ? "#fb923c" : strategy.color);
        tick.title = `${strategy.name}  E${ep.epoch} CP${ep.previous}→${ep.width}  @ ${fmtMs(ep.dispatch_ms)} / drain ${fmtMs(ep.drain_ms)}`;
        tick.addEventListener("click", () => {
          pausePlayback();
          setTime(ep.dispatch_ms + 0.001);
        });
        track.appendChild(tick);
      }
      const playhead = document.createElement("div");
      playhead.className = "tl-playhead";
      track.appendChild(playhead);
      lane.appendChild(label);
      lane.appendChild(track);
      container.appendChild(lane);
      state.lanes.set(strategy.key, playhead);
    }
  }

  /* ── time & playback ───────────────────────────────────── */
  function setTime(t) {
    if (!state.bundle) return;
    state.t = Math.min(state.bundle.maxMs, Math.max(0, Number(t) || 0));
    updateGlobalUI();
    render(false);
  }

  function togglePlay() {
    if (!state.bundle) return;
    if (state.playing) pausePlayback();
    else {
      if (state.t >= state.bundle.maxMs - 0.001) state.t = 0;
      state.playing = true;
      state.lastFrame = performance.now();
      updatePlayButton();
      state.raf = requestAnimationFrame(playLoop);
    }
  }

  function pausePlayback() {
    if (!state.playing) return;
    state.playing = false;
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = null;
    updatePlayButton();
  }

  function playLoop(ts) {
    if (!state.playing || !state.bundle) return;
    const dt = Math.min(120, Math.max(0, ts - state.lastFrame));
    state.lastFrame = ts;
    const next = state.t + dt * state.speed;
    if (next >= state.bundle.maxMs) {
      state.t = state.bundle.maxMs;
      state.playing = false;
      state.raf = null;
      updatePlayButton();
      updateGlobalUI();
      render(false);
      return;
    }
    state.t = next;
    updateGlobalUI();
    render(false);
    state.raf = requestAnimationFrame(playLoop);
  }

  function updatePlayButton() {
    const e = state.els;
    if (!e.btnPlay) return;
    e.btnPlay.classList.toggle("playing", state.playing);
    e.playIcon.textContent = state.playing ? "⏸" : "▶";
    e.playLabel.textContent = state.playing ? "暂停" : "播放";
  }

  function stepEpoch(dir) {
    if (!state.bundle) return;
    const times = state.epochSteps;
    let target = null;
    if (dir > 0) target = times.find((x) => x > state.t + 0.0008);
    else target = [...times].reverse().find((x) => x < state.t - 0.0008);
    if (target == null) target = dir > 0 ? state.bundle.maxMs : 0;
    setTime(target);
  }

  function updateGlobalUI() {
    const b = state.bundle;
    if (!b) return;
    const e = state.els;
    const maxMs = Math.max(1e-6, b.maxMs);
    const pct = Math.min(100, Math.max(0, (state.t / maxMs) * 100));
    e.globalSlider.value = String(state.t);
    e.globalSlider.style.setProperty("--p", `${pct}%`);
    e.globalTimeLabel.textContent = `t = ${fmtSec(state.t)} s`;
    e.globalPercent.textContent = `${pct.toFixed(1)}%`;
    for (const playhead of state.lanes.values()) playhead.style.left = `${pct}%`;
  }

  /* ── render ────────────────────────────────────────────── */
  function signatureFor(strategy, st, card) {
    const ep = st.displayEpoch;
    const active = st.activeEpoch;
    let readySig = "";
    if (active) {
      for (const r of active.receiptsArr) readySig += (state.t >= r.ready_ms - 1e-6 ? "1" : "0");
    }
    return [
      st.phase,
      ep ? `${ep.epoch}:${ep.width}` : "-",
      st.completedEpochs.length,
      st.waiting.length, st.current.length, st.done.length, st.future.length,
      state.pinned || "",
      state.compact ? "1" : "0",
      card.collapsed ? "1" : "0",
      card.eventOpen ? "1" : "0",
      card.sections.queue ? "1" : "0", card.sections.plan ? "1" : "0", card.sections.dp ? "1" : "0",
      readySig,
    ].join("|");
  }

  function render(force) {
    if (!state.bundle) return;
    const b = state.bundle;
    for (const strategy of b.strategies) {
      const card = state.cards.get(strategy.key);
      if (!card) continue;
      const st = M.stateAt(strategy, b.trace, state.t);
      updateCardHeader(strategy, st, card);
      updateCardProgress(strategy, st, card);
      if (card.collapsed) {
        card.refs.body.classList.add("hidden");
        card.refs.body.innerHTML = "";
        card.sig = null;
        continue;
      }
      card.refs.body.classList.remove("hidden");
      const sig = signatureFor(strategy, st, card);
      if (force || sig !== card.sig) {
        card.refs.body.innerHTML = renderCardBody(strategy, st, card);
        card.sig = sig;
      }
      card.el.classList.toggle("compact", state.compact);
      card.el.classList.toggle("pinned-hit", Boolean(state.pinned));
    }
    updatePinDrawer();
  }

  function updateCardHeader(strategy, st, card) {
    const refs = card.refs;
    const phaseEl = refs.phase;
    phaseEl.textContent = PHASE_LABEL[st.phase] || st.phase;
    phaseEl.className = "phase-badge " + phaseClass(st.phase);
    const ep = st.displayEpoch;
    const chips = [];
    if (ep) chips.push(`<span class="chip accent"><span class="dot"></span><b>CP${ep.width}</b></span>`);
    chips.push(`<span class="chip">epoch <b>${st.epochLabel}</b></span>`);
    if (ep && ep.transition) chips.push(`<span class="chip accent">CP${ep.previous}→CP${ep.width}</span>`);
    chips.push(`<span class="chip">队列 <b>${st.waiting.length}</b> 等 / <b>${st.current.length}</b> 本轮 / <b>${st.done.length}</b> 完成</span>`);
    chips.push(`<span class="chip">活跃 DP <b>${st.activeRanks}/8</b></span>`);
    if (strategy.transitions) chips.push(`<span class="chip">切换 <b>${strategy.transitions}</b></span>`);
    refs.headchips.innerHTML = chips.join("");
    const collapseBtn = card.el.querySelector('[data-act="toggle-card"]');
    if (collapseBtn) collapseBtn.innerHTML = `<span class="txt">${card.collapsed ? "展开" : "收起"}</span> ${card.collapsed ? "▸" : "▾"}`;
  }

  function updateCardProgress(strategy, st, card) {
    const refs = card.refs;
    const pct = Math.min(100, Math.max(0, st.epochFraction * 100));
    refs.epochFill.style.width = `${pct}%`;
    refs.reqFill.style.width = `${Math.min(100, st.doneFraction * 100)}%`;
    const ep = st.displayEpoch;
    refs.epochText.innerHTML = `Epoch <b>${st.epochLabel}</b>${ep ? ` · <b>CP${ep.width}</b>` : ""}`;
    refs.reqText.innerHTML = `请求 <b>${st.doneSet.size}/${state.bundle.trace.totalRequests}</b> · 等待 <b>${st.waiting.length}</b>`;
  }

  function renderCardBody(strategy, st, card) {
    const sections = card.sections;
    const parts = [];
    parts.push(renderKpis(strategy, st));
    parts.push(`
      <section class="panel queue-panel ${sections.queue ? "" : "is-collapsed"}">
        <div class="panel-head">
          <div class="panel-title"><span class="kicker">QUEUE</span> 请求队列 <span class="panel-sub">未到达 ${st.future.length} · 等待 ${st.waiting.length} · 本轮 ${st.current.length} · 完成 ${st.done.length}</span></div>
          <button class="panel-collapse-btn" data-act="toggle-section" data-section="queue" data-key="${esc(strategy.key)}">${sections.queue ? "折叠 ▴" : "展开 ▾"}</button>
        </div>
        ${sections.queue ? `<div class="panel-body">${renderQueue(strategy, st, card)}</div>` : ""}
      </section>`);
    parts.push(`
      <section class="panel plan-panel ${sections.plan ? "" : "is-collapsed"}">
        <div class="panel-head">
          <div class="panel-title"><span class="kicker">PLAN</span> P 实例 · 本轮拉取 / 分组</div>
          <button class="panel-collapse-btn" data-act="toggle-section" data-section="plan" data-key="${esc(strategy.key)}">${sections.plan ? "折叠 ▴" : "展开 ▾"}</button>
        </div>
        ${sections.plan ? `<div class="panel-body">${renderPlan(strategy, st, card)}</div>` : ""}
      </section>`);
    parts.push(`
      <section class="panel dp-panel ${sections.dp ? "" : "is-collapsed"}">
        <div class="panel-head">
          <div class="panel-title"><span class="kicker">DP DATA</span> 每 DP rank / CP lane 计算数据</div>
          <button class="panel-collapse-btn" data-act="toggle-section" data-section="dp" data-key="${esc(strategy.key)}">${sections.dp ? "折叠 ▴" : "展开 ▾"}</button>
        </div>
        ${sections.dp ? `<div class="panel-body">${renderDp(strategy, st, card)}</div>` : ""}
      </section>`);
    parts.push(`
      <section class="panel event-panel">
        <div class="panel-head">
          <div class="panel-title"><span class="kicker">EVENT</span> 事件日志 <span class="panel-sub">plan / receipt / drain 原始字段</span></div>
          <button class="panel-collapse-btn" data-act="toggle-event" data-key="${esc(strategy.key)}">${card.eventOpen ? "收起 ▴" : "展开 ▾"}</button>
        </div>
        ${card.eventOpen ? `<div class="event-body">${renderEventLog(strategy, st)}</div>` : ""}
      </section>`);
    return parts.join("");
  }

  function renderKpis(strategy, st) {
    const s = strategy.summary || {};
    const k = [];
    if (s.elapsed_s != null) k.push(`<span class="kpi">elapsed <b>${Number(s.elapsed_s).toFixed(2)}s</b></span>`);
    if (s.input_tokens_per_s != null) k.push(`<span class="kpi">吞吐 <b>${Math.round(Number(s.input_tokens_per_s)).toLocaleString("en-US")} tok/s</b></span>`);
    if (s.ttft_ms) k.push(`<span class="kpi">TTFT p50/p95 <b>${Number(s.ttft_ms.p50).toFixed(0)}/${Number(s.ttft_ms.p95).toFixed(0)}ms</b></span>`);
    const widths = strategy.epochs.reduce((acc, ep) => { acc[ep.width] = (acc[ep.width] || 0) + 1; return acc; }, {});
    k.push(`<span class="kpi">width 分布 <b>${Object.entries(widths).map(([w, n]) => `CP${w}:${n}`).join(" · ") || "—"}</b></span>`);
    k.push(`<span class="kpi">切换 <b>${strategy.transitions}</b></span>`);
    if (strategy.limits) k.push(`<span class="kpi">limit <b>${strategy.limits.tokens} tok / ${strategy.limits.sequences} seq</b></span>`);
    if (s.window != null) k.push(`<span class="kpi">window <b>${s.window}</b></span>`);
    if (Array.isArray(s.thresholds)) k.push(`<span class="kpi">thresholds <b>${s.thresholds.join(" / ")}</b></span>`);
    return `<div class="kpi-row">${k.join("")}</div>`;
  }

  function requestExtra(strategy, st, req, status, index) {
    const served = strategy.servedBy.get(req.id);
    const out = strategy.outputs.get(req.id);
    const bits = [];
    if (status === "current" && served) {
      bits.push(`<span class="tag">E${served.epoch} CP${served.width} G${served.group}</span>`);
    } else if (status === "done" && served) {
      bits.push(`<span class="tag">E${served.epoch} CP${served.width} G${served.group}</span>`);
      if (out) bits.push(`<span class="badge">ttft ${out.ttft_ms.toFixed(1)}ms</span>`);
    } else if (status === "waiting") {
      bits.push(`<span class="badge">#${index + 1}</span>`);
      if (st.windowSize && index < st.windowSize) bits.push(`<span class="window-tag">窗口内</span>`);
    } else if (status === "future") {
      bits.push(`<span>arr ${req.arrival_ms}ms</span>`);
    }
    if (status === "future" || status === "waiting") bits.push(`<span>arr ${req.arrival_ms}ms</span>`);
    else bits.push(`<span>arr ${req.arrival_ms}ms</span>`);
    if (out && status !== "done" && status !== "current") bits.push(`<span class="badge">ttft ${out.ttft_ms.toFixed(1)}ms</span>`);
    return bits.join("");
  }

  function renderReqChip(strategy, st, req, status, index) {
    const pinned = state.pinned === req.id;
    return `<button class="req-chip ${reqStatusClass(status)} ${pinned ? "pinned" : ""}" data-req="${esc(req.id)}" title="${esc(req.id)} · L${req.length} · arrival ${req.arrival_ms}ms">
      <span class="req-top"><span class="req-id">${esc(req.id)}</span><span class="req-len">L${req.length}</span></span>
      <span class="req-meta"><span class="tag">${STATUS_LABEL[status]}</span>${requestExtra(strategy, st, req, status, index)}</span>
    </button>`;
  }

  function renderQueueGroup(title, dotClass, list, status, strategy, st) {
    if (!list.length) {
      return `<div class="queue-group ${dotClass}">
        <div class="queue-group-head"><span class="q-label"><span class="q-dot"></span>${title}</span><span class="q-count">0</span></div>
      </div>`;
    }
    const chips = list.map((req, idx) => renderReqChip(strategy, st, req, status, idx)).join("");
    return `<div class="queue-group ${dotClass}">
      <div class="queue-group-head">
        <span class="q-label"><span class="q-dot"></span>${title}</span>
        <span class="q-count">${list.length} 条${status === "waiting" && st.windowSize ? ` · 窗口 ${st.windowSize}` : ""}</span>
      </div>
      <div class="req-list">${chips}</div>
    </div>`;
  }

  function renderQueue(strategy, st, card) {
    return `<div class="queue-groups">
      ${renderQueueGroup("本轮拉取 / 计算中", "q-current", st.current, "current", strategy, st)}
      ${renderQueueGroup("等待中 (waiting)", "q-waiting", st.waiting, "waiting", strategy, st)}
      ${renderQueueGroup("未到达 (future)", "q-future", st.future, "future", strategy, st)}
      ${renderQueueGroup("已完成 (done)", "q-done", st.done, "done", strategy, st)}
    </div>`;
  }

  function renderPlan(strategy, st, card) {
    const ep = st.displayEpoch;
    if (!ep) {
      return `<div class="plan-empty">尚未开始第一轮 forward；队列中的请求等待 P 拉取。</div>`;
    }
    const isActive = st.phase === "active" && st.activeEpoch === ep;
    const width = ep.width;
    const groupCount = Math.max(0, 8 / width);
    const groups = Array.from({ length: groupCount }, (_, i) => ep.groups[i] || []);
    const transition = ep.previous !== ep.width;
    const meta = [
      `<span class="plan-badge ${isActive ? "active" : ""}">E${ep.epoch} ${isActive ? "本轮计算中" : "已完成/上一轮"}</span>`,
      `<span class="plan-badge ${transition ? "transition" : ""}">CP${ep.previous} → <b>CP${ep.width}</b></span>`,
      `<span class="plan-badge">groups <b>${groups.length}</b></span>`,
      `<span class="plan-badge">请求 <b>${ep.keys.length}</b> · tokens <b>${fmtInt(ep.tokens)}</b></span>`,
      `<span class="plan-badge">dispatch <b>${fmtMs(ep.dispatch_ms)}</b> · drain <b>${fmtMs(ep.drain_ms)}</b></span>`,
    ].join("");
    const groupHtml = groups.map((group, g) => {
      const tokens = group.reduce((s, id) => s + ((state.bundle.trace.byId.get(id) || {}).length || 0), 0);
      const empty = group.length === 0;
      const chips = empty
        ? `<span class="placeholder-label">placeholder · 空组占位</span>`
        : group.map((id) => {
            const req = state.bundle.trace.byId.get(id);
            return `<button class="mini-req ${state.pinned === id ? "pinned" : ""}" data-req="${esc(id)}" title="L${req ? req.length : "?"}">${esc(id)}</button>`;
          }).join("");
      return `<div class="group-box ${empty ? "empty" : "active"}">
        <div class="group-box-head"><span><b>G${g}</b> · ${group.length} req</span><span>${empty ? "empty" : `${fmtInt(tokens)} tok`}</span></div>
        <div class="group-box-body">${chips}</div>
      </div>`;
    }).join("");
    return `<div class="plan-meta">${meta}</div><div class="group-grid">${groupHtml}</div>`;
  }

  function renderDp(strategy, st, card) {
    const ep = st.displayEpoch;
    if (!ep) {
      return `<div class="plan-empty">尚未开始 forward；8 个 DP rank 等待第一批请求。</div>`;
    }
    const width = ep.width;
    const groupCount = Math.max(0, 8 / width);
    const groups = Array.from({ length: groupCount }, (_, i) => ep.groups[i] || []);
    const boxes = [];
    for (let g = 0; g < groupCount; g++) {
      const groupReqs = groups[g];
      const real = groupReqs.length > 0;
      const leader = g * width;
      const reqChips = real
        ? groupReqs.map((id) => {
            const req = state.bundle.trace.byId.get(id);
            return `<button class="mini-req ${state.pinned === id ? "pinned" : ""}" data-req="${esc(id)}">${esc(id)} <span style="color:var(--muted)">L${req ? req.length : "?"}</span></button>`;
          }).join("")
        : `<span class="empty-tag">placeholder 空组</span>`;
      const cells = [];
      for (let lane = 0; lane < width; lane++) {
        const rank = g * width + lane;
        const receipt = ep.receipts[rank] || null;
        const ready = receipt ? (st.phase !== "active" || state.t >= receipt.ready_ms - 1e-6) : false;
        const computing = real && receipt && !ready && st.phase === "active";
        const cellClass = [
          "rank-cell",
          real ? "real" : "placeholder",
          computing ? "computing" : "",
          (state.pinned && groupReqs.includes(state.pinned)) ? "pinned-hit" : "",
        ].join(" ");
        const statusText = !real ? "placeholder" : computing ? "计算中" : "真实计算";
        const statusCls = !real ? "placeholder" : computing ? "computing" : "real";
        const metricGrid = receipt
          ? `<div class="rank-grid">
              <span>executed_cp <b>${receipt.executed_cp == null ? "—" : receipt.executed_cp}</b></span>
              <span>width <b>${receipt.width}</b></span>
              <span>rows <b>${receipt.rows}</b></span>
              <span>total_q <b>${fmtInt(receipt.total_q)}</b></span>
              <span>mirror_rows <b>${fmtInt(receipt.mirror_rows)}</b></span>
              <span class="extra">context_index <b>${receipt.context_index == null ? "—" : receipt.context_index}</b></span>
              <span class="extra">gathers <b>${receipt.gathers}</b></span>
              <span class="extra">ready <b>${fmtMs(receipt.ready_ms)}</b></span>
            </div>`
          : `<div class="rank-empty">等待 receipt…</div>`;
        let tokenHtml = "";
        if (!real) {
          tokenHtml = `<div class="token-note">placeholder：空组占位，仍参与 EP 集合通信</div>`;
        } else if (receipt && receipt.tokens.length) {
          if (ready) {
            const shown = receipt.tokens.slice(0, 4).map((tok) => {
              const cls = state.pinned === tok.request_id ? " pinned" : "";
              return `<div class="token-row${cls}">${esc(tok.request_id)} → tok ${tok.token_id} · ${esc(tok.finish_reason)} · ttft ${tok.ttft_ms.toFixed(1)}ms</div>`;
            }).join("");
            const more = receipt.tokens.length > 4 ? `<div class="token-note">+${receipt.tokens.length - 4} more</div>` : "";
            tokenHtml = `<div class="rank-tokens">${shown}${more}</div>`;
          } else {
            tokenHtml = `<div class="token-note">输出 token 计算中…</div>`;
          }
        } else if (real && lane > 0) {
          tokenHtml = `<div class="token-note">CP 分片计算 · 无独立输出 token</div>`;
        } else if (real && lane === 0) {
          tokenHtml = `<div class="token-note">leader/lane0 · 暂无输出 token</div>`;
        }
        cells.push(`<div class="${cellClass}">
          <div class="rank-head">
            <span><span class="rank-id">R${rank}</span> <span class="rank-lane">lane ${lane}${lane === 0 ? " · leader" : ""}</span></span>
            <span class="rank-status ${statusCls}">${statusText}</span>
          </div>
          ${metricGrid}
          ${tokenHtml}
        </div>`);
      }
      boxes.push(`<div class="dp-group">
        <div class="dp-group-head"><span><b>Group G${g}</b> · CP${width} · leader R${leader}</span><span>${real ? `${groupReqs.length} 条请求` : "空组"}</span></div>
        <div class="group-box-body">${reqChips}</div>
        <div class="dp-ranks">${cells.join("")}</div>
      </div>`);
    }
    return `<div class="dp-groups">${boxes.join("")}</div>`;
  }

  function renderEventLog(strategy, st) {
    const ep = st.displayEpoch;
    if (!ep) return `<div class="plan-empty">暂无事件</div>`;
    const planObj = {
      epoch: ep.epoch, previous: ep.previous, width: ep.width, groups: ep.groups,
      dispatch_ms: Math.round(ep.dispatch_ms * 1000) / 1000, drain_ms: Math.round(ep.drain_ms * 1000) / 1000,
    };
    const receiptsObj = ep.receiptsArr.map((r) => ({
      rank: r.rank, lane: r.lane, executed_cp: r.executed_cp, rows: r.rows,
      total_q: r.total_q, mirror_rows: r.mirror_rows, context_index: r.context_index,
      gathers: r.gathers, tokens: r.tokens, ready_ms: Math.round(r.ready_ms * 1000) / 1000,
    }));
    return `<div class="event-block"><h4>plan · E${ep.epoch}</h4><pre>${esc(JSON.stringify(planObj, null, 2))}</pre></div>
      <div class="event-block"><h4>receipts · E${ep.epoch} (${ep.receiptsArr.length} ranks)</h4><pre>${esc(JSON.stringify(receiptsObj, null, 2))}</pre></div>`;
  }

  /* ── pin drawer ────────────────────────────────────────── */
  function updatePinDrawer() {
    const drawer = state.els.pinDrawer;
    if (!state.pinned || !state.bundle) {
      drawer.classList.add("hidden");
      return;
    }
    const b = state.bundle;
    const req = b.trace.byId.get(state.pinned);
    if (!req) {
      drawer.classList.add("hidden");
      return;
    }
    drawer.classList.remove("hidden");
    state.els.pinId.textContent = req.id;
    state.els.pinMeta.innerHTML = `<span class="chip">长度 <b>${req.length}</b> tokens</span><span class="chip">arrival <b>${req.arrival_ms}ms</b></span><span class="chip">全局 t <b>${fmtSec(state.t)}s</b></span>`;
    const rows = b.strategies.map((strategy) => {
      const st = M.stateAt(strategy, b.trace, state.t);
      const served = strategy.servedBy.get(req.id);
      const out = strategy.outputs.get(req.id);
      let status = "future";
      if (st.doneSet.has(req.id)) status = "done";
      else if (st.activeKeys.has(req.id)) status = "current";
      else if (req.arrival_ms <= state.t + 1e-9) status = "waiting";
      const bits = [];
      bits.push(`<b>${STATUS_LABEL[status]}</b>`);
      if (served) bits.push(`E${served.epoch} · CP${served.width} · G${served.group} · leader R${served.leaderRank}`);
      if (out) bits.push(`tok ${out.token_id} · ${esc(out.finish_reason)} · ttft ${out.ttft_ms.toFixed(1)}ms`);
      if (status === "waiting") {
        const pos = st.waiting.findIndex((r) => r.id === req.id);
        if (pos >= 0) bits.push(`队列位置 #${pos + 1}${st.windowSize && pos < st.windowSize ? " (窗口内)" : ""}`);
      }
      if (status === "future") bits.push(`arrival ${req.arrival_ms}ms 尚未到达`);
      return `<div class="pin-row" style="--swatch:${strategy.color}">
        <div class="pin-strategy"><span class="pin-swatch"></span>${esc(strategy.name)}</div>
        <div class="pin-state">${bits.join("<br>")}</div>
      </div>`;
    });
    state.els.pinGrid.innerHTML = rows.join("");
  }

  window.addEventListener("DOMContentLoaded", init);
})();
