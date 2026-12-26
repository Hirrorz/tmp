(() => {
  "use strict";
  const M = window.ReplayModel;
  const $ = (q, root = document) => root.querySelector(q);
  const $$ = (q, root = document) => [...root.querySelectorAll(q)];
  const $id = id => document.getElementById(id);
  const esc = value => String(value ?? "—").replace(/[&<>"']/g, c => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[c]);
  const fmt = new Intl.NumberFormat("en-US", {maximumFractionDigits:3});
  const n = v => Number.isFinite(v) ? fmt.format(v) : "—";
  const sec = v => (v / 1000).toFixed(3);
  const ms = v => Number.isFinite(v) ? v.toFixed(1) + " ms" : "—";
  const pct = v => (100 * Math.max(0, Math.min(v,1))) + "%";
  const setText = (el, value) => { if (el.textContent !== String(value)) el.textContent = value; };
  const repeat = (count, fn) => Array.from({length:count}, (_, i) => fn(i)).join("");
  const phases = {before:"尚未开始", active:"运行中", finished:"已完成", gap:"等待下一轮", empty:"无事件"};
  const states = {current:"计算中", waiting:"等待中", future:"未到达", done:"已完成"};
  const paths = {
    upload:'M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
    database:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0M4 6v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
    down:'m6 9 6 6 6-6', up:'m6 15 6-6 6 6',
    keyboard:'M3 5h18a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 21 19H3a1.5 1.5 0 0 1-1.5-1.5v-11A1.5 1.5 0 0 1 3 5zM5 9h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M5 12h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M8 15.5h8',
    activity:'M2 12h4l4-9 4 18 4-9h4', reset:'M3.5 10A9 9 0 1 1 6 18M3.5 4v6H10',
    prev:'M6 5v14M18 5 8 12l10 7Z', next:'M18 5v14M6 5l10 7-10 7Z',
    play:'M7 4.8a1 1 0 0 1 1.5-.9l12 7.2a1.05 1.05 0 0 1 0 1.8l-12 7.2A1 1 0 0 1 7 19.2Z',
    pause:'M6 5h3.5v14H6zM14.5 5H18v14h-3.5z',
    close:'m6 6 12 12M18 6 6 18', search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0m-2 5.5 5 5',
    expand:'m7 8 5-5 5 5M7 16l5 5 5-5', collapse:'m7 4 5 5 5-5M7 20l5-5 5 5',
    focus:'M3 9V5q0-2 2-2h4m6 0h4q2 0 2 2v4m0 6v4q0 2-2 2h-4m-6 0H5q-2 0-2-2v-4M16 12a4 4 0 1 0-8 0 4 4 0 1 0 8 0',
    pin:'m15 3 6 6-3 1-4 4-.5 4.5L5 10l5-.5 4-4zM9 15l-6 6',
    queue:'M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5',
    plan:'M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4M6 16v-4h12v4',
    grid:'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
    log:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16', stats:'M4 20v-8m8 8V4m8 16V8',
    future:'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 1 1 17 0M12 7v5l3 2',
    current:'M3 12h4l3-8 4 16 3-8h4', done:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
    waiting:'M6 3h12M6 21h12M7 3v4l5 5-5 5v4m10 0v-4l-5-5 5-5V3',
    shuffle:'M3 6h3c5 0 7 12 12 12h3m-3-3 3 3-3 3M3 18h3c2 0 3-1 4-3m4-6c1-2 2-3 4-3h3m-3-3 3 3-3 3',
  };
  function icon(key) {
    return `<svg class="ico i-${key}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
  }
  $$("[data-icon]").forEach(el => el.outerHTML = icon(el.dataset.icon));
  const nameOf = s => s.key === "dcp" ? "Dynamic CP" : "Fixed " + s.short;
  const labelOf = s => s.key === "dcp" ? "DCP" : nameOf(s);
  function glyph(s) {
    if (s.key === "dcp") return icon("shuffle");
    const count = Number(s.short.slice(2));
    const cols = count === 8 ? 4 : count === 1 ? 1 : 2;
    const rows = count / cols;
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${repeat(count, i =>
      `<rect x="${1+i%cols*22/cols}" y="${2+Math.floor(i/cols)*20/rows}" width="${22/cols-1.6}" height="${20/rows-1.8}" rx="${count===8?1:2}" fill="currentColor"/>`)}</svg>`;
  }

  let bundle, views, steps, t = 0, speed = 1, playing = false, frame, last;
  let pinned = null, lastPinSignature, focused = false, restoreViews, loadId = 0;
  const chart = $id("chart"), slider = $id("scrub"), board = $id("strategies");
  const drawer = $id("drawer"), search = $id("search"), results = $id("results");
  const tip = $id("tip"), notice = $id("notice");
  let noticeTimer;
  function tell(message, error = false) {
    clearTimeout(noticeTimer);
    notice.hidden = false;
    notice.classList.toggle("error", error);
    $("span",notice).textContent = message;
    if (!error) noticeTimer = setTimeout(() => notice.hidden = true, 3000);
  }

  // Preserve exact dispatch boundaries. Rounding milliseconds before stateAt can select the previous epoch.
  function load(raw, local) {
    const b = M.buildBundle(raw);
    if (b.missingStrategies.length || b.warnings.length || !(b.maxMs > 0 && Number.isFinite(b.maxMs))) {
      throw new Error([...b.missingStrategies, ...b.warnings].join(" ") || "回放时长无效");
    }
    pause();
    t = 0;
    bundle = b;
    focused = false;
    restoreViews = null;
    pinned = lastPinSignature = null;
    search.value = "";
    closePopups();
    drawer.hidden = notice.hidden = tip.hidden = true;
    document.body.classList.remove("pinned","key-mode");
    const trace = b.trace;
    $id("count").textContent = b.strategies.length;
    $id("totals").innerHTML = `<span><b>${n(trace.totalRequests)}</b> 请求</span><span><b>${n(trace.totalTokens)}</b> tokens</span>`;
    $id("dataName").textContent = local ? raw.name : raw.name.split("/").pop().replace(/\s*\(window=.*\)/,"").trim();
    $id("dataDetail").innerHTML = `<p>${local ? "本地 JSONL" : "内置实验"} · ${esc(raw.name)}</p><p>摘要一致 · ${b.strategies.length} 个策略</p><small>summary.digest</small><code>${esc(b.strategies[0].summary.digest)}</code>`;
    $id("duration").textContent = sec(b.maxMs) + " s";
    slider.max = b.maxMs;
    const allTimes = [0, b.maxMs];
    views = b.strategies.map(s => {
      const run = Array.isArray(raw.runs) ? raw.runs.find(r => r.key === s.key) : raw.runs[s.key];
      const logs = new Map(), outputs = new Map();
      for (const row of run.events || run) {
        if (!["plan","receipt","drain"].includes(row.event)) continue;
        const ep = Number(row.epoch);
        if (!logs.has(ep)) logs.set(ep, {plan:[],receipt:[],drain:[]});
        logs.get(ep)[row.event].push(row);
      }
      for (const ep of s.epochs) {
        allTimes.push(Math.max(0, ep.dispatch_ms));
        for (const r of ep.receiptsArr) {
          if (r.rank % ep.width !== 0 || (r.lane != null && r.lane !== 0)) continue;
          for (const tok of r.tokens) outputs.set(tok.request_id, {...tok, ready:r.ready_ms});
        }
      }
      return {s, logs, outputs, open:s.key==="dcp", panels:{queue:true,plan:true,dp:true,log:false,stats:false}, queues:{}};
    });
    steps = [...new Set(allTimes)].sort((a,b) => a-b);
    buildChart();
    buildBoard();
    setTime(local ? 0 : b.maxMs/3);
    updateModes();
    window.scrollTo(0,0);
  }

  function buildChart() {
    const max = bundle.maxMs;
    const head = '<span class="axis-name">策略</span><div id="ruler"></div><span class="epoch-col">Epoch</span><span class="end-col">总耗时</span>';
    chart.innerHTML = head + views.map(({s}) => {
      const bars = s.epochs.map(ep => {
        const pos = pct(ep.dispatch_ms/max), extent = pct((ep.drain_ms - Math.max(0,ep.dispatch_ms))/max);
        const change = ep.transition ? "CP" + ep.previous + " → " : "";
        return `<button class="epoch${ep.transition?" changed":""}" style="left:${pos};width:${extent}" data-ix="${ep.epochIndex}" aria-label="${nameOf(s)} E${ep.epoch} ${change}CP${ep.width}，${ms(ep.dispatch_ms)}"><span class="ink"></span><span class="ep-text">${s.key==="dcp"?"CP"+ep.width:"E"+ep.epoch}</span></button>`;
      }).join("");
      return `<button class="axis-label" data-s="${s.key}" title="展开并定位到 ${nameOf(s)}"><i></i>${labelOf(s)}</button>
        <div class="lane" data-s="${s.key}">${bars}</div>
        <span class="epoch-col counter"></span><span class="end-col endtime">${sec(s.max_ms)}<small> s</small></span>`;
    }).join("") + '<div class="guides"><div id="ticks"></div><div id="cursor"><b></b></div></div>';
    views.forEach((v,i) => {
      v.lane = $$(".lane",chart)[i];
      v.bars = $$(".epoch",v.lane);
      v.count = $$(".counter",chart)[i];
    });
    resizeRuler();
  }
  let rulerLabels = [], plotWidth = 0;
  function moveLabels() {
    for (const item of rulerLabels) {
      const hidden = Math.abs(item.at-t) / bundle.maxMs * plotWidth < (plotWidth<400?35:46);
      if (hidden !== item.label.hidden) item.label.hidden = hidden;
    }
  }
  function resizeRuler() {
    if (!bundle) return;
    const size = $("#ruler").clientWidth, max = bundle.maxMs;
    const stepWanted = max / Math.max(2, Math.floor(size/102));
    const power = 10**Math.floor(Math.log10(stepWanted));
    const step = power * [1,2,2.5,5,10].find(k => k*power >= stepWanted);
    let html = "";
    for (let i=0; i*step < max && i<100; i++) {
      const val = i*step;
      const label = max >= 1000 ? n(val/1000)+"s" : n(val)+"ms";
      html += `<div class="rule" style="left:${pct(val/max)}"><span>${label}</span></div>`;
    }
    $id("ticks").innerHTML = html;
    plotWidth = size;
    rulerLabels = $$(".rule span",chart).map((label,i)=>({label,at:i*step}));
    moveLabels();
  }
  new ResizeObserver(resizeRuler).observe(chart);
  function updateLane(v) {
    const {s,st,bars} = v;
    if (v.lastActive !== st.activeEpoch || v.lastComplete !== st.completedEpochs.length) {
      s.epochs.forEach((ep,i) => {
        const active = st.activeEpoch === ep, el = bars[i];
        el.classList.toggle("active",active);
        el.classList.toggle("past",ep.drain_ms <= t + 1e-9);
      });
      v.lastActive = st.activeEpoch;
      v.lastComplete = st.completedEpochs.length;
      v.count.innerHTML = `<b>${st.displayEpoch?.epoch ?? 0}</b> / ${s.totalEpochs}`;
    }
    const ep = st.activeEpoch;
    if (ep) bars[ep.epochIndex].style.setProperty("--part",pct((t-ep.dispatch_ms)/(ep.drain_ms-ep.dispatch_ms)));
  }
  function buildBoard() {
    const panels = [["queue","queue","P 实例 · 请求队列"],["plan","plan","调度计划","Plan"],["dp","grid","DP Rank / CP Lane"],["log","log","事件日志"],["stats","stats","实验汇总"]];
    board.innerHTML = views.map(({s}) => {
      const ticks = s.epochs.map(ep => `<button class="tick${ep.transition?" changed":""}" data-ix="${ep.epochIndex}" aria-label="跳到 E${ep.epoch} CP${ep.previous} → CP${ep.width}"></button>`).join("");
      const column = (key,label,content="") => `<div class="metric ${key}"><span>${label}</span><strong data-ref="${key}"></strong>${content}</div>`;
      return `<article data-s="${s.key}">
        <div class="summary">
          <button class="title-cell" data-toggle aria-controls="body-${s.key}">
            <span class="glyph">${glyph(s)}</span>
            <span><strong>${nameOf(s)}</strong><span class="phase"><span data-ref="phase"></span><em data-ref="width"></em></span></span>
          </button>
          <div class="progress ep-progress">
            <div>Epoch <span data-ref="epNumber"></span></div>
            <div class="meter"><i data-ref="epFill"></i><div class="tick-list">${ticks}</div></div>
          </div>
          <div class="progress req-progress">
            <div>请求完成 <span data-ref="done"></span></div>
            <div class="meter"><i data-ref="doneFill"></i></div>
          </div>
          <div class="measures">
            ${column("current","本轮")}${column("waiting","等待中")}
            ${column("ranks","活跃 DP",'<div class="rank-meter">'+repeat(8,()=>"<i></i>")+'</div>')}
            ${column("changes","宽度切换")}
            ${column("throughput","吞吐量 <small>tok/s</small>")}
          </div>
          <button data-toggle class="square fold" aria-controls="body-${s.key}">${icon("down")}</button>
        </div>
        <div class="body" id="body-${s.key}">${panels.map(([key,ico,title,extra]) =>
          `<section class="panel ${key}" data-panel="${key}">
            <button class="panel-toggle" aria-controls="${s.key}-${key}">${icon(ico)}<strong>${title}</strong>${extra?"<span>"+extra+"</span>":""}<span class="sub"></span>${icon("down")}</button>
            <div class="content" id="${s.key}-${key}"></div></section>`).join("")}
        </div>
      </article>`;
    }).join("");
    for (const v of views) {
      v.el = $('article[data-s="'+v.s.key+'"]');
      v.refs = Object.fromEntries($$("[data-ref]",v.el).map(r => [r.dataset.ref,r]));
      v.dots = $$(".rank-meter i",v.el);
      v.refs.throughput.title = "全程平均输入吞吐量";
      v.refs.throughput.textContent = n(Math.round(v.s.summary.input_tokens_per_s));
      v.parts = Object.fromEntries($$(".panel",v.el).map(el=>[el.dataset.panel,{el,button:$("button",el),content:$(".content",el),sub:$(".sub",el)}]));
      visibility(v);
    }
  }
  function visibility(v) {
    $(".body",v.el).hidden = !v.open;
    $$(".summary [data-toggle]",v.el).forEach(el => {
      el.setAttribute("aria-expanded", v.open);
      el.setAttribute("aria-label", (v.open ? "折叠 " : "展开 ") + nameOf(v.s));
    });
    for (const [key,p] of Object.entries(v.parts)) {
      p.button.setAttribute("aria-expanded", v.panels[key]);
      p.content.hidden = !v.panels[key];
    }
  }
  function updateSummary(v) {
    const {refs:r,s,st} = v;
    const ep = st.displayEpoch;
    r.epFill.style.width = pct(st.epochFraction);
    const sig = [st.phase,ep?.epoch,st.done.length,st.current.length,st.waiting.length].join("|");
    if (sig===v.headSig) return;
    v.headSig = sig;
    setText(r.phase,phases[st.phase]);
    r.phase.dataset.phase = st.phase;
    if (r.width.textContent !== st.widthLabel) {
      setText(r.width,st.widthLabel);
      if (ep?.transition && !matchMedia("(prefers-reduced-motion: reduce)").matches)
        r.width.animate([{backgroundColor:"var(--light)"},{backgroundColor:"transparent"}],{duration:480});
    }
    r.epNumber.innerHTML = `<b>${ep?.epoch ?? 0}</b> / ${s.totalEpochs}`;
    r.done.innerHTML = `<b>${st.done.length}</b> / ${bundle.trace.totalRequests}`;
    r.doneFill.style.width = pct(st.doneFraction);
    setText(r.waiting,st.waiting.length);
    setText(r.current,st.current.length);
    r.ranks.innerHTML = st.activeRanks + "<small> / 8</small>";
    v.dots.forEach((dot,i) => dot.classList.toggle("on",!!st.activeEpoch?.groups[Math.floor(i/ep.width)]?.length));
    const changes = ep ? s.epochs.slice(0,ep.epochIndex+1).filter(e=>e.transition).length : 0;
    r.changes.innerHTML = changes + "<small> 次</small>";
    r.changes.title = "截至当前 " + changes + " 次，全程 " + s.transitions + " 次";
    setText(v.parts.queue.sub, "本轮 " + st.current.length + "　等待 " + st.waiting.length + "　未到达 " + st.future.length + "　完成 " + st.done.length);
    setText(v.parts.plan.sub, ep ? "E" + ep.epoch + (st.activeEpoch ? " · 本轮" : " · 最近完成") : "等待分发");
    setText(v.parts.dp.sub, ep ? (8/ep.width) + " 组 × " + ep.width + " lanes" : "8 个 rank 待命");
    setText(v.parts.log.sub, ep ? "E" + ep.epoch + " · plan / receipt / drain" : "暂无事件");
    setText(v.parts.stats.sub, "TTFT p50 " + ms(s.summary.ttft_ms?.p50) + "　p95 " + ms(s.summary.ttft_ms?.p95));
  }

  // Lists keep a stable scroll container and only mount visible rows plus a small buffer.
  const rowHeight = 76;
  function buildQueues(v) {
    const root = v.parts.queue.content;
    root.innerHTML = Object.entries(states).map(([key,title]) => `<div class="bucket ${key}" data-q="${key}">
      <div class="bucket-title">${icon(key)}${key==="current"?"本轮拉取 · ":""}${title}<b></b><small></small></div>
      <div class="queue-scroll" tabindex="0" aria-label="${title}请求"><div class="queue-space"></div></div></div>`).join("");
    for (const el of $$(".bucket",root)) {
      const q = {key:el.dataset.q,el,scroller:$(".queue-scroll",el),space:$(".queue-space",el),list:[]};
      v.queues[q.key] = q;
      q.scroller.addEventListener("scroll",() => drawRows(v,q),{passive:true});
    }
  }
  const isPinned = id => id === pinned ? " selected" : "";
  const service = srv => srv ? `E${srv.epoch} · CP${srv.width} · G${srv.group} · R${srv.leaderRank}` : "未记录服务";
  function requestRow(v,req,key,i) {
    const srv = v.s.servedBy.get(req.id), out = v.outputs.get(req.id);
    const inWindow = key === "waiting" && i < v.st.windowSize;
    const wait = key === "waiting" ? `<em>#${i+1}${inWindow ? " 窗口内" : ""}</em>` : "";
    const id = esc(req.id);
    return `<button class="request${isPinned(req.id)}" data-req="${id}" style="top:${i*rowHeight}px" aria-pressed="${req.id===pinned}" title="${id} · ${states[key]} · 最终服务 ${service(srv)} · leader R${srv?.leaderRank ?? "—"}">
      <span><b>${id}</b><strong>${n(req.length)} tok</strong></span>
      <span><small>到达 ${n(req.arrival_ms)} ms</small>${wait || "<small>"+states[key]+"</small>"}</span>
      <span class="record" title="全程记录 · 服务 epoch、CP 宽度、分组、leader rank、TTFT"><small>${service(srv)}</small><small>TTFT ${ms(out?.ttft_ms)}</small></span>
    </button>`;
  }
  function drawRows(v,q,force=false) {
    const count = q.list.length;
    const first = Math.max(0, Math.floor(q.scroller.scrollTop / rowHeight)-2);
    if (!force && q.first===first) return;
    q.first = first;
    q.space.innerHTML = count ? q.list.slice(first,first+10).map((req,i) => requestRow(v,req,q.key,i+first)).join("")
      : `<div class="empty">${icon(q.key)}暂无${states[q.key]}请求</div>`;
  }
  function updateQueues(v) {
    if (!v.queues.current) buildQueues(v);
    for (const q of Object.values(v.queues)) {
      if (focused && ["future","done"].includes(q.key)) continue;
      const list = v.st[q.key];
      if (q.list === list && q.visibleMode===focused) continue;
      const before = q.list;
      q.visibleMode = focused;
      q.list = list;
      setText($("b",q.el), list.length);
      if (q.key==="waiting") setText($("small",q.el), v.st.windowSize ? "窗口 "+v.st.windowSize : "");
      if (q.key==="current") setText($("small",q.el), v.st.activeEpoch ? "E"+v.st.activeEpoch.epoch : "");
      q.space.style.height = list.length ? list.length*rowHeight + "px" : "100%";
      if (q.key==="current" && before[0]!==list[0]) q.scroller.scrollTop = 0;
      if (pinned && !before.includes(bundle.trace.byId.get(pinned))) {
        const i = list.indexOf(bundle.trace.byId.get(pinned));
        if (i>=0) q.scroller.scrollTop = Math.max(0,(i-1)*rowHeight);
      }
      if (before.length !== list.length || before[0]!==list[0] || before.at(-1)!==list.at(-1) || q.first==null) {
        drawRows(v,q,true);
        if (q.key==="current" && before.length && list.length && !matchMedia("(prefers-reduced-motion: reduce)").matches)
          q.space.animate([{transform:"translateY(3px)",opacity:.72},{transform:"none",opacity:1}],{duration:140});
      }
    }
  }
  const reqLink = id => `<button data-req="${esc(id)}" class="req-link${isPinned(id)}" aria-pressed="${id===pinned}" title="${esc(id)} · ${n(bundle.trace.byId.get(id)?.length)} tok">${esc(id)}</button>`;
  function planView(ep) {
    if (!ep) return '<div class="empty">等待第一轮 dispatch</div>';
    const groups = ep.groups.map((g,i) => {
      const tokens = g.reduce((a,id) => a + (bundle.trace.byId.get(id)?.length || 0),0);
      return `<div class="group${g.length?"":" placeholder"}" data-group="${i}">
        <div><b>G${i}</b><span>${g.length} 请求</span><span>${n(tokens)} tok</span></div>
        <div>${g.length?g.map(reqLink).join(""):"<small>placeholder · 空组</small>"}</div></div>`;
    }).join("");
    return `<div class="facts">
      <span class="${ep.transition?"change":""}"><b>CP${ep.previous} → CP${ep.width}</b> ${ep.transition?"切换":"保持"}</span>
      <span>分组 <b>${8/ep.width}</b></span><span>请求 <b>${ep.keys.length}</b></span><span>tokens <b>${n(ep.tokens)}</b></span>
      <span>dispatch <b>${n(ep.dispatch_ms)} ms</b></span><span>drain <b>${n(ep.drain_ms)} ms</b></span>
      <span>耗时 <b>${ms(ep.drain_ms-ep.dispatch_ms)}</b></span>
      </div><div class="groups" style="--cols:${8/ep.width}">${groups}</div>`;
  }
  const metrics = ["executed_cp", "width", "rows", "total_q", "mirror_rows", "context_index", "gathers", "ready_ms"];
  function ranksView(v,ep) {
    if (!ep) return '<div class="empty">8 个 DP rank 等待首轮计划</div>';
    const w = ep.width;
    const columns = Array.from({length:8},(_,rank) => {
      const r = ep.receipts[rank], group = Math.floor(rank/w), lane = rank%w;
      const real = !!ep.groups[group]?.length;
      const ready = r && t >= r.ready_ms;
      const state = !real ? "placeholder" : !r ? "未记录" : ready ? "已就绪" : "计算中";
      return {r,group,lane,real,ready,state,rank};
    });
    const cells = fn => columns.map(c =>
      `<td data-group="${c.group}" class="${c.lane===0?"start ":""}${c.real?"":"placeholder"}">${fn(c)}</td>`).join("");
    const groupHeads = ep.groups.map((ids,i) => `<th colspan="${w}" data-group="${i}" class="group-cell">
      G${i} <small>· ${ids.length?ids.length+" 请求":"空组"}</small><div>${ids.map(reqLink).join("")}</div></th>`).join("");
    const rows = metrics.map(k => `<tr class="${["context_index","gathers","ready_ms"].includes(k)?"detail":""}">
      <th scope="row">${k}</th>${cells(({r}) => n(r?.[k]))}</tr>`).join("");
    function tokenCell({r,real,ready,lane}) {
      if (!real) return "空组占位";
      if (lane>0) return "CP 分片计算<br>无独立输出 token";
      if (!r) return "未记录";
      if (!ready) return "等待就绪";
      if (!r.tokens.length) return "无输出 token";
      return r.tokens.map(tok => `<div class="token">${reqLink(tok.request_id)}<br><b>tok ${esc(tok.token_id)}</b><br>${esc(tok.finish_reason)} · ${ms(tok.ttft_ms)}</div>`).join("");
    }
    return `<div class="matrix-wrap" tabindex="0" aria-label="每个 rank 的回执"><table class="matrix">
      <thead><tr><th>CP${w} 分组</th>${groupHeads}</tr></thead>
      <tbody><tr><th scope="row">Rank / Lane</th>${cells(c=>`<b>R${c.rank}</b> · L${c.lane} ${c.lane===0?"<em>Leader</em>":""}`)}</tr>
      <tr><th scope="row">计算状态</th>${cells(c=>`<span class="compute ${!c.real?"idle":c.ready?"ready":""}">${c.state}</span>`)}</tr>
      ${rows}<tr class="outputs"><th scope="row">输出 token</th>${cells(tokenCell)}</tr></tbody></table></div>`;
  }
  function logsView(v,ep) {
    if (!ep) return '<div class="empty">暂无事件</div>';
    const logs = v.logs.get(ep.epoch);
    return Object.entries(logs).map(([key,arr]) => `<div><b>${key} · ${arr.length}</b>
      <pre tabindex="0">${esc(JSON.stringify(key==="plan" ? arr[0] : arr,null,2))}</pre></div>`).join("");
  }
  function statsView({s}) {
    const sum = s.summary;
    const items = [
      ["总耗时", ms(s.max_ms)],["吞吐量",n(Math.round(sum.input_tokens_per_s))+" tok/s"],
      ["TTFT p50",ms(sum.ttft_ms?.p50)],["TTFT p95",ms(sum.ttft_ms?.p95)],
      ["各宽度轮数",Object.entries(s.widthCounts).map(([k,v])=>"CP"+k+" × "+v).join("　")],
      ["切换次数（plan / summary）",s.transitions + " / " + (sum.transitions ?? "—")],
      ["Window",sum.window],["Thresholds", Array.isArray(sum.thresholds)?sum.thresholds.join(" / "):"—"],
      ["Limits", n(s.limits?.tokens)+" tok / "+n(s.limits?.sequences)+" seq"],
    ];
    return '<div class="facts">'+items.map(([k,val])=>`<span>${k} <b>${esc(val)}</b></span>`).join("")+'</div>';
  }
  function highlight(v) {
    const g = pinned && v.st.displayEpoch ? v.st.displayEpoch.groups.findIndex(a=>a.includes(pinned)) : -1;
    $$("[data-group]",v.el).forEach(el => el.classList.toggle("hit",Number(el.dataset.group)===g));
  }
  function updateBody(v) {
    if (!v.open) return;
    const ep = v.st.displayEpoch;
    const put = (key,sig,make) => {
      const part = v.parts[key];
      if (!v.panels[key] || part.sig===sig) return;
      const x = $(".matrix-wrap",part.content)?.scrollLeft ?? 0;
      part.content.innerHTML = make();
      if (x) $(".matrix-wrap",part.content).scrollLeft = x;
      part.sig = sig;
      if (pinned) highlight(v);
    };
    if (v.panels.queue) updateQueues(v);
    put("plan",ep,()=>planView(ep));
    const ready = ep ? ep.receiptsArr.map(r=>Number(t>=r.ready_ms)).join("") : "";
    put("dp",(ep?.epoch ?? "-")+"|"+ready,()=>ranksView(v,ep));
    if (!focused) {
      put("log",ep,()=>logsView(v,ep));
      put("stats",true,()=>statsView(v));
    }
  }

  // Re-evaluate the event model at changes only. Interpolate the two moving indicators between events.
  function setTime(value,force=false) {
    if (!bundle || !Number.isFinite(value)) return;
    const old = t;
    t = Math.max(0,Math.min(bundle.maxMs,value));
    const pos = pct(t/bundle.maxMs);
    slider.value = t;
    slider.setAttribute("aria-valuetext",sec(t)+" 秒");
    $id("fill").style.width = pos;
    $id("clock").textContent = sec(t);
    $id("cursor").style.left = pos;
    moveLabels();
    slider.title = (t/bundle.maxMs*100).toFixed(1) + "% · " + n(t) + " ms";
    $("#cursor b").textContent = sec(t)+"s";
    $id("prev").disabled = t===0;
    $id("next").disabled = t===bundle.maxMs;
    let refreshPin = false;
    for (const v of views) {
      if (force || !v.st || t<old || t>=v.nextChange) {
        v.st = M.stateAt(v.s,bundle.trace,t);
        const ep = v.st.activeEpoch;
        v.nextChange = Math.min(
          v.st.future[0]?.arrival_ms ?? Infinity,
          v.s.epochs[(v.st.latestStarted?.epochIndex ?? -1)+1]?.dispatch_ms ?? Infinity,
          ep?.drain_ms ?? Infinity, ...(ep?.receiptsArr || []).map(r=>r.ready_ms>t?r.ready_ms:Infinity)
        );
        updateSummary(v);
        updateBody(v);
        refreshPin = true;
      } else if (v.st.activeEpoch) {
        const ep = v.st.activeEpoch;
        v.refs.epFill.style.width = pct((ep.epochIndex + (t-ep.dispatch_ms)/(ep.drain_ms-ep.dispatch_ms))/v.s.totalEpochs);
      }
      updateLane(v);
    }
    if (pinned && refreshPin) renderPin();
  }
  function pause() {
    playing = false;
    cancelAnimationFrame(frame);
    const btn = $id("play");
    btn.innerHTML = icon("play");
    btn.setAttribute("aria-label","播放");
  }
  function animate(ts) {
    if (!playing) return;
    const diff = Math.max(0,ts-last);
    last = ts;
    setTime(t+diff*speed);
    if (t>=bundle.maxMs) pause();
    else frame = requestAnimationFrame(animate);
  }
  function togglePlay() {
    if (!bundle) return;
    if (playing) return pause();
    if (t>=bundle.maxMs) setTime(0);
    playing = true;
    last = performance.now();
    $id("play").innerHTML=icon("pause");
    $id("play").setAttribute("aria-label","暂停");
    frame = requestAnimationFrame(animate);
  }
  function jump(time) { if (playing) pause(); setTime(time); }
  function step(dir) {
    if (!bundle) return;
    const target = dir>0 ? steps.find(x=>x>t) : [...steps].reverse().find(x=>x<t);
    jump(target ?? (dir>0 ? bundle.maxMs : 0));
  }
  function renderPin() {
    const req = bundle.trace.byId.get(pinned);
    drawer.hidden = !req;
    document.body.classList.toggle("pinned",!!req);
    if (!req) { lastPinSignature = null; return; }
    const rows = views.map(({s,st,outputs}) => {
      const state = st.doneSet.has(pinned) ? "done" : st.activeKeys.has(pinned) ? "current" : req.arrival_ms <= t ? "waiting" : "future";
      const idx = state==="waiting" ? st.waiting.indexOf(req) : -1;
      const position = idx<0 ? "" : " #"+(idx+1)+(idx<st.windowSize ? " · 窗口内":"");
      const srv = s.servedBy.get(pinned), out = outputs.get(pinned);
      const stamp = out && t>=out.ready ? "已输出" : "最终记录";
      return `<div class="pin-col" data-s="${s.key}">
        <div><strong>${labelOf(s)}</strong><span class="${state}">${states[state]}${position}</span></div>
        <div class="served">${service(srv)?.replace("· R","· Leader R")}</div>
        <div class="final">${out ? stamp+" · tok "+esc(out.token_id)+" · "+esc(out.finish_reason) : "未记录输出"}</div>
        <div>TTFT <b>${ms(out?.ttft_ms)}</b></div>
      </div>`;
    }).join("");
    if (rows===lastPinSignature && $id("pinnedId").textContent===pinned) return;
    lastPinSignature = rows;
    $id("pinnedId").textContent = pinned;
    $id("pinnedInfo").textContent = n(req.length)+" tokens　·　到达 "+n(req.arrival_ms)+" ms";
    $id("compare").innerHTML = rows;
  }
  function pin(id, source) {
    if (!bundle) return;
    pinned = id===pinned ? null : id;
    if (pinned) pause();
    closePopups();
    tip.hidden = true;
    for (const v of views) {
      for (const q of Object.values(v.queues)) {
        const index = pinned ? q.list.indexOf(bundle.trace.byId.get(pinned)) : -1;
        if (index>=0 && !(source && q.el.contains(source))) {
          q.scroller.scrollTop = Math.max(0,(index-1)*rowHeight);
          drawRows(v,q,true);
        }
      }
      highlight(v);
    }
    $$("[data-req]",board).forEach(btn => {
      btn.classList.toggle("selected",btn.dataset.req===pinned);
      btn.setAttribute("aria-pressed",btn.dataset.req===pinned);
    });
    renderPin();
  }
  function updateModes() {
    document.body.classList.toggle("key-mode",focused);
    for (const btn of $$("[data-mode]")) {
      const mode=btn.dataset.mode;
      const active=mode==="key" ? focused : !focused && views.every(v=>mode==="none" ? !v.open : v.open && v.panels.queue && v.panels.plan && v.panels.dp);
      btn.setAttribute("aria-pressed",active);
    }
  }
  function mode(key) {
    if (!views) return;
    const exit = key==="key" && focused;
    if (key==="key" && !focused) restoreViews = views.map(v=>({open:v.open,panels:{...v.panels}}));
    focused = key==="key" && !exit;
    views.forEach((v,i) => {
      if (exit) Object.assign(v,restoreViews[i]);
      else {
        v.open = key!=="none";
        if (v.open) Object.assign(v.panels,{queue:true,plan:true,dp:true,log:false,stats:false});
      }
      visibility(v);
    });
    updateModes();
    setTime(t,true);
  }
  const viewFor = el => views.find(v => v.s.key===el.closest("[data-s]")?.dataset.s);
  board.addEventListener("click",e=>{
    const req = e.target.closest("[data-req]");
    if (req) return pin(req.dataset.req,req);
    const article = e.target.closest("article");
    if (!article) return;
    const v = viewFor(article), tick=e.target.closest(".tick");
    if (tick) return jump(v.s.epochs[+tick.dataset.ix].dispatch_ms);
    if (e.target.closest(".summary")) v.open=!v.open;
    else if (e.target.closest(".panel-toggle")) {
      const key = e.target.closest(".panel").dataset.panel;
      v.panels[key] = !v.panels[key];
    } else return;
    visibility(v);
    updateModes();
    if (v.open) setTime(t,true);
  });
  for (const btn of $$("[data-mode]")) btn.onclick=()=>mode(btn.dataset.mode);
  $id("play").onclick=togglePlay;
  $id("prev").onclick=()=>step(-1);
  $id("next").onclick=()=>step(1);
  $id("reset").onclick=()=>jump(0);
  $id("toTop").onclick=()=>window.scrollTo({top:0,behavior:"instant"});
  $id("close").onclick=()=>pin(null);
  slider.onpointerdown=pause;
  slider.oninput=()=>jump(Number(slider.value));
  $id("speeds").onclick=e=>{
    const btn=e.target.closest("[data-speed]");
    if (!btn) return;
    speed = Number(btn.dataset.speed);
    $$("[data-speed]").forEach(el=>el.setAttribute("aria-pressed",el===btn));
  };

  // Distinguish a click on an epoch from dragging the playhead across the plot.
  let drag = null;
  function seekAt(x) {
    const rect = $("#ruler").getBoundingClientRect();
    jump(bundle.maxMs * (x-rect.left)/rect.width);
  }
  chart.addEventListener("pointerdown",e=>{
    if (e.button!==0 || !e.target.closest(".lane,#ruler")) return;
    pause();
    drag = {start:e.clientX, moved:false, bar:e.target.closest(".epoch"),id:e.pointerId};
    chart.setPointerCapture(e.pointerId);
  });
  chart.addEventListener("pointermove",e=>{
    if (!drag || drag.id!==e.pointerId) return;
    if (Math.abs(e.clientX-drag.start)>3) drag.moved=true;
    if (drag.moved) { tip.hidden=true; seekAt(e.clientX); }
  });
  chart.addEventListener("pointerup",e=>{
    if (!drag || drag.id!==e.pointerId) return;
    if (!drag.moved && drag.bar) jump(viewFor(drag.bar).s.epochs[+drag.bar.dataset.ix].dispatch_ms);
    else seekAt(e.clientX);
    drag=null;
  });
  chart.onlostpointercapture=()=>drag=null;
  chart.addEventListener("click",e=>{
    const label=e.target.closest(".axis-label"), bar=e.target.closest(".epoch");
    if (label) {
      const v=viewFor(label);
      v.open=true;
      visibility(v);
      updateModes();
      setTime(t,true);
      v.el.scrollIntoView({block:"start"});
    } else if (bar && e.detail===0) jump(viewFor(bar).s.epochs[+bar.dataset.ix].dispatch_ms);
  });
  document.addEventListener("pointerover",e=>{
    const el=e.target.closest(".epoch,.tick");
    if (!el || drag || e.pointerType==="touch") {tip.hidden=true;return;}
    const v=viewFor(el), ep=v.s.epochs[+el.dataset.ix];
    const rect=el.getBoundingClientRect();
    tip.innerHTML=`<b>${labelOf(v.s)}　E${ep.epoch}　${ep.transition?"CP"+ep.previous+" → ":""}CP${ep.width}</b>
      <div>${n(ep.dispatch_ms)} – ${n(ep.drain_ms)} ms</div><div>${ep.keys.length} 请求 · ${n(ep.tokens)} tokens</div>`;
    tip.hidden=false;
    tip.style.left=Math.max(8,Math.min(innerWidth-tip.offsetWidth-8,rect.left+rect.width/2-tip.offsetWidth/2))+"px";
    tip.style.top=(rect.top>tip.offsetHeight+10 ? rect.top-tip.offsetHeight-8 : rect.bottom+8)+"px";
  });
  document.addEventListener("pointerout",e=>{if (e.target.closest(".epoch,.tick")) tip.hidden=true;});
  window.addEventListener("scroll",()=>tip.hidden=true,true);
  function closePopups() {
    $$(".popover").forEach(el=>el.hidden=true);
    $$(".popup-host button[aria-expanded]").forEach(el=>el.setAttribute("aria-expanded","false"));
  }
  for (const id of ["keys","dataset"]) {
    const btn=$id(id), menu=$id(btn.getAttribute("aria-controls"));
    btn.onclick=()=>{
      const open=menu.hidden;
      closePopups();
      menu.hidden=!open;
      btn.setAttribute("aria-expanded",open);
    };
  }
  document.addEventListener("pointerdown",e=>{
    if (!e.target.closest(".popup-host")) closePopups();
  });
  function findRequests() {
    if (!bundle) return;
    closePopups();
    const query=search.value.trim().toLowerCase();
    const found=bundle.trace.sorted.filter(r=>r.id.toLowerCase().includes(query)).slice(0,40);
    results.innerHTML=found.map(req=>`<button data-req="${esc(req.id)}"><b>${esc(req.id)}</b><span>${n(req.length)} tok</span></button>`).join("") || "<span>没有匹配的请求</span>";
    results.hidden=false;
    results.scrollTop=0;
  }
  search.onfocus=search.oninput=findRequests;
  search.onclick=()=>{ if(results.hidden) findRequests(); };
  results.onclick=e=>{
    const btn=e.target.closest("button");
    if (btn) {pin(btn.dataset.req);search.value="";}
  };
  document.addEventListener("keydown",e=>{
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key==="Escape") {
      if ($(".popover:not([hidden])")) {closePopups();search.blur();}
      else if (!notice.hidden) notice.hidden=true;
      else if (pinned) pin(null);
      return;
    }
    if (e.target===search || results.contains(e.target)) {
      const buttons=$$("button",results);
      if (e.key==="Enter" && e.target===search) {buttons[0]?.click();search.blur();}
      if (["ArrowDown","ArrowUp"].includes(e.key)) {
        e.preventDefault();
        const index = buttons.indexOf(e.target)+(e.key==="ArrowDown"?1:-1);
        (index<0 ? search : buttons[index])?.focus();
      }
      return;
    }
    if (e.key==="/") {e.preventDefault();search.focus();return;}
    if (e.code==="Space") {e.preventDefault();if (!e.repeat) togglePlay();}
    if (e.key==="ArrowLeft" || e.key==="ArrowRight") {e.preventDefault();step(e.key==="ArrowLeft"?-1:1);}
    if (e.target===slider && (e.key==="Home" || e.key==="End")) {e.preventDefault();jump(e.key==="Home"?0:bundle.maxMs);}
  });

  async function readFiles(files) {
    if (!files.length) return;
    pause();
    const thisLoad=++loadId;
    try {
      if (files.length!==6) throw new Error("已选择 "+files.length+" 个文件，请同时选择 1 份 trace 和 5 份 run，共 6 个 JSONL 文件");
      tell("正在读取本地数据…");
      const entries=await Promise.all(files.map(async f=>({name:f.name,text:await f.text()})));
      if (thisLoad!==loadId) return;
      const raw=window.ReplayImport.parse(entries);
      load(raw,true);
      tell("已载入本地 JSONL，5 个策略的 summary.digest 一致");
    } catch (err) { if (thisLoad===loadId) tell("载入失败 · "+err.message,true); }
  }
  $id("upload").onclick=()=>$id("files").click();
  $id("files").onchange=e=>{readFiles([...e.target.files]);e.target.value="";};
  $id("restore").onclick=()=>{
    loadId++;
    if (window.REPLAY_DEFAULT_RAW) {load(window.REPLAY_DEFAULT_RAW,false);tell("已恢复默认 v2 数据");}
    else tell("未找到 data_v2.js",true);
  };
  $("button",notice).onclick=()=>notice.hidden=true;
  let depth=0;
  window.addEventListener("dragenter",e=>{
    if (e.dataTransfer.types.includes("Files")) {depth++;$id("drop").hidden=false;}
  });
  window.addEventListener("dragover",e=>{if (e.dataTransfer.types.includes("Files")) e.preventDefault();});
  window.addEventListener("dragleave",()=>{if (--depth<=0) {depth=0;$id("drop").hidden=true;}});
  window.addEventListener("drop",e=>{
    e.preventDefault();depth=0;$id("drop").hidden=true;
    readFiles([...e.dataTransfer.files]);
  });
  document.addEventListener("visibilitychange",()=>{if (document.hidden) pause();});
  if (window.REPLAY_DEFAULT_RAW) load(window.REPLAY_DEFAULT_RAW,false);
  else tell("缺少 data_v2.js，请载入本地 JSONL",true);
})();
