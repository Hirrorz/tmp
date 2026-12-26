(() => {
  "use strict";
  const $ = (id) => document.getElementById(id),
    $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const { configFor, modes, validate, generate } = Engine;
  const path = {
    upload: "M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
    download: "M12 3v13m-5-5 5 5 5-5M4 17v3h16v-3",
    file: "M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4",
    down: "m6 9 6 6 6-6",
    close: "M5 5l14 14M19 5 5 19",
    settings: "M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11M8 4v4m8 2v4M8 16v4",
    reset: "M3 10A9 9 0 1 1 6 18M3 4v6H9",
    shuffle: "M3 6h3c5 0 7 12 12 12h3m-3-3 3 3-3 3M3 18h3c2 0 3-1 4-3m4-6c1-2 2-3 4-3h3m-3-3 3 3-3 3",
    info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.2",
    time: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2",
    tokens: "M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4",
    power: "M13 2 4 14h7l-1 8 10-13h-8Z",
    hit: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 12h.1",
    edit: "M4 5h9M4 5v15h15v-8M9 15l1-4 9-9 3 3-9 9z",
    length: "M4 20v-5m5 5V9m6 11V4m5 16v-8",
    pool: "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0M4 6v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  };
  const icon = (name) =>
    `<svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path d="${path[name]}"/></svg>`;
  $$("[data-i]").forEach((el) => (el.outerHTML = icon(el.dataset.i)));
  const fmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
  const n = (x) => fmt.format(x),
    pc = (x) => (x * 100).toFixed(1) + "%";
  const short = (x) => (x >= 1e6 ? n(x / 1e6) + "M" : x >= 1000 ? n(x / 1000) + "k" : n(x));
  const esc = (x) =>
    String(x).replace(
      /[&<>"']/g,
      (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
    );
  let c = configFor(),
    data = null,
    mode = "count",
    timer,
    noticeTimer,
    busy = false;
  let page = 0,
    sortKey = "arrival_ms",
    direction = 1;
  const openSections = new Set(matchMedia("(max-width:760px)").matches ? [] : ["arrival", "length", "hit"]);
  function notify(msg, delay = 4000) {
    clearTimeout(noticeTimer);
    $("notice").textContent = msg;
    $("notice").hidden = false;
    if (delay) noticeTimer = setTimeout(() => ($("notice").hidden = true), delay);
  }
  function get(key) {
    const [a, b] = key.split(".");
    return b ? c[a][b] : c[a];
  }
  function set(key, v) {
    const [a, b] = key.split(".");
    if (b) c[a][b] = v;
    else c[a] = v;
  }
  function field(key, label, unit = "", step = "any") {
    const scale = unit === "%" ? 100 : 1;
    return `<label>${label}<span class="input"><input type="number" step="${step}" data-key="${key}" data-scale="${scale}" value="${Number((get(key) * scale).toPrecision(12))}"><small>${unit}</small></span></label>`;
  }
  const pair = (a, b) => '<div class="pair">' + a + b + "</div>";
  const opt = (values, selected) =>
    Object.entries(values)
      .map(
        ([key, label]) => `<option value="${key}" ${selected === key ? "selected" : ""}>${esc(label)}</option>`,
      )
      .join("");
  const select = (key, label, dict) =>
    `<label>${label}<select data-key="${key}">${opt(dict, get(key))}</select></label>`;
  const edit = (key, label) =>
    `<button class="edit" data-edit="${key}">${icon("edit")}${label}<span>${get(key).length} 项</span></button>`;
  function section(id, name, ico, html) {
    return `<details data-key="${id}" ${openSections.has(id) ? "open" : ""}><summary>${icon(ico)}${name}${icon("down")}</summary><div class="fields">${html}</div></details>`;
  }
  function form() {
    const a = c.arrival,
      l = c.length,
      h = c.hit,
      k = c.cache;
    const options =
      Object.keys(spec.presets)
        .map(
          (key, i) =>
            (i === 0
              ? '<optgroup label="业务场景">'
              : i === 10
                ? '</optgroup><optgroup label="调度实验">'
                : "") + opt({ [key]: spec.presets[key].title }, c.preset),
        )
        .join("") + "</optgroup>";
    $("scenario").innerHTML = `<label>场景模板<select id="preset">${options}</select></label>
    <p>${esc(spec.presets[c.preset].description)}</p>
    <div class="pair"><label>生成方式<select id="size"><option value="count">固定请求数</option><option value="time" ${c.duration_s ? "selected" : ""}>固定时长</option></select></label>
    ${c.duration_s ? field("duration_s", "持续时长", "s") : field("count", "请求数量", "条", "1")}</div>
    ${field("seed", "随机种子", "", "1")}`;
    const ranges = pair(field("hit.min", "最低命中", "%"), field("hit.max", "最高命中", "%"));
    const ab = pair(field("hit.alpha", "Alpha"), field("hit.beta", "Beta"));
    let ap = select("arrival.mode", "到达模式", modes.arrival);
    if (["constant", "poisson"].includes(a.mode)) ap += field("arrival.qps", "目标 QPS");
    if (a.mode === "gamma") ap += pair(field("arrival.qps", "平均 QPS"), field("arrival.cv", "变异系数 CV"));
    if (["periodic", "burst"].includes(a.mode))
      ap +=
        pair(field("arrival.qps", "基础 QPS"), field("arrival.peak", "峰值 QPS")) +
        pair(
          field("arrival.period_s", "周期", "s"),
          a.mode === "burst" ? field("arrival.burst_s", "峰值时长", "s") : "",
        );
    if (a.mode === "batch")
      ap += pair(field("arrival.batch", "每批请求", "条"), field("arrival.period_s", "批次间隔", "s"));
    if (a.mode === "piecewise") ap += edit("arrival.segments", "编辑分段 QPS");
    if (a.mode === "empirical") ap += edit("arrival.timestamps_ms", "编辑到达时间戳");
    let lp =
      select("length.mode", "长度分布", modes.length) +
      pair(field("length.min", "最短 L"), field("length.max", "最长 L"));
    lp +=
      {
        fixed: field("length.fixed", "固定长度"),
        bimodal:
          field("length.long_weight", "长请求占比", "%") +
          pair(field("length.split", "短峰上界位置", "%"), field("length.long_start", "长峰下界位置", "%")) +
          "<p>峰的位置按最短 L 到最长 L 的区间计算。</p>",
        normal: pair(field("length.center", "均值"), field("length.sd", "标准差")),
        lognormal: pair(field("length.center", "中位数"), field("length.sigma", "对数标准差")),
        pareto: field("length.alpha", "形状参数 α"),
        histogram: edit("length.bins", "编辑长度分桶"),
        empirical: edit("length.samples", "编辑长度样本"),
        sequence: edit("length.samples", "编辑长度序列"),
      }[l.mode] || "";
    lp += field("length.align", "长度对齐", "tokens");
    let hp = select("hit.mode", "目标命中分布", modes.hit);
    hp +=
      {
        fixed: field("hit.fixed", "目标命中率", "%"),
        uniform: ranges,
        beta: ab + ranges,
        zero_beta: field("hit.zero", "冷请求比例", "%") + ab + ranges,
        bimodal: field("hit.high_weight", "高命中权重", "%") + ranges,
        conditional: edit("hit.matrix", "编辑条件概率矩阵"),
        histogram: edit("hit.bins", "编辑命中分桶"),
        alternate: field("hit.max", "高命中比例", "%"),
        sequence: edit("hit.values", "编辑命中序列"),
        fixed_q: field("hit.q", "新增 Q", "tokens"),
      }[h.mode] || "";
    hp += pair(field("hit.block", "Block 大小"), field("hit.min_new", "最少新增 Q"));
    let kp = select("cache.mode", "前缀复用方式", modes.cache);
    if (k.mode === "pool")
      kp +=
        pair(field("cache.pool_size", "前缀池容量"), field("cache.zipf", "Zipf 指数")) +
        "<p>前缀按热度选取。独立导出预热请求，实际命中需要运行器支持。</p>";
    if (k.mode === "session")
      kp +=
        pair(field("cache.reuse", "复用概率", "%"), field("cache.turns", "最多轮数")) +
        field("cache.gap_ms", "同一会话最小间隔", "ms") +
        `<label class="check"><input type="checkbox" data-key="cache.grow" ${k.grow ? "checked" : ""}>后续轮次追加输入，封顶于最长 L</label>`;
    if (k.mode === "target")
      kp += "<p>各请求独立生成 token。目标值只写入元数据，供支持显式命中的运行器使用。</p>";
    $("params").innerHTML =
      section("arrival", "请求到达", "time", ap) +
      section("length", "输入长度 L", "length", lp) +
      section("hit", "缓存命中 H", "hit", hp) +
      section("cache", "前缀与会话", "pool", kp) +
      section(
        "tokens",
        "Token ID 范围",
        "tokens",
        pair(field("tokens.min", "最小 ID"), field("tokens.max", "最大 ID")) +
          "<p>请按实际词表调整连续 ID 范围，避开特殊 token。</p>",
      );
    $$("details").forEach(
      (el) =>
        (el.ontoggle = () =>
          el.open ? openSections.add(el.dataset.key) : openSections.delete(el.dataset.key)),
    );
  }
  function reset(name) {
    c = configFor(name);
    form();
    refresh();
  }
  $("reset").onclick = () => reset(c.preset);
  $("shuffle").onclick = () => {
    c.seed = Math.floor(Math.random() * 4294967296);
    form();
    refresh();
  };
  const aside = document.querySelector("aside");
  aside.addEventListener("input", (e) => {
    const el = e.target;
    if (el.type !== "number") return;
    set(el.dataset.key, el.value === "" ? NaN : Number(el.value) / Number(el.dataset.scale));
    clearTimeout(timer);
    timer = setTimeout(refresh, 180);
  });
  aside.addEventListener("change", (e) => {
    const el = e.target;
    if (el.id === "preset") return reset(el.value);
    if (el.id === "size") {
      c.count = el.value === "count" ? 512 : 0;
      c.duration_s = c.count ? 0 : 60;
    } else if (el.tagName === "SELECT" || el.type === "checkbox") {
      set(el.dataset.key, el.type === "checkbox" ? el.checked : el.value);
      if (el.dataset.key === "hit.mode" && el.value === "history") c.cache.mode = "session";
      if (el.dataset.key === "cache.mode" && c.cache.mode !== "session" && c.hit.mode === "history")
        c.hit.mode = "conditional";
      if (c.arrival.mode === "empirical" && c.count > c.arrival.timestamps_ms.length)
        c.count = c.arrival.timestamps_ms.length;
      if (
        el.dataset.key === "length.mode" &&
        el.value === "fixed" &&
        (c.length.fixed < c.length.min || c.length.fixed > c.length.max)
      )
        c.length.fixed = Math.ceil(c.length.min / c.length.align) * c.length.align;
    } else return;
    form();
    refresh();
  });
  $("load").onclick = () => $("local").click();
  $("local").onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      const imported = configFor(d.preset ?? "mixed", d);
      validate(imported);
      c = imported;
      form();
      refresh();
      notify("已导入 " + f.name);
    } catch (error) {
      notify("导入失败 · " + error.message);
    }
  };

  // Row editor for conditional weights, histograms, time segments and empirical samples.
  let editing, draft;
  const editors = {
    "hit.matrix": [
      "条件概率矩阵",
      ["L 上限", "0%", "0–50%", "50–80%", "80–95%", "95–100%"],
      "按 L 从小到大匹配上限，每行权重自动归一化。最后一行覆盖其余长度。",
    ],
    "hit.bins": [
      "命中率分桶",
      ["下限 (%)", "上限 (%)", "权重"],
      "设为 [0, 0] 表示冷请求。各行权重按总和归一化。",
    ],
    "length.bins": [
      "长度分桶",
      ["最短 L", "最长 L", "权重"],
      "每个区间需在当前长度范围内，至少包含一个可对齐的 L。",
    ],
    "arrival.segments": [
      "分段流量",
      ["持续秒数", "QPS"],
      "依次执行各段并循环，直到达到请求数或时长。QPS 可以为 0。",
    ],
    "length.samples": ["输入长度样本", null, "粘贴长度数组，支持逗号、空格或换行分隔。"],
    "arrival.timestamps_ms": ["到达时间样本", null, "粘贴按时间排序的毫秒数，用空格或逗号分隔。不会循环。"],
    "hit.values": ["目标命中率序列", null, "使用 0 到 1 的小数，逗号、空格或换行分隔。"],
  };
  function drawSheet() {
    const [title, labels, desc] = editors[editing];
    $("issue").textContent = "";
    $("editor-title").textContent = title;
    $("instructions").textContent = desc;
    $("append").hidden = !labels;
    if (!labels) {
      $("sheet").innerHTML = '<textarea aria-label="样本序列"></textarea>';
      $("sheet").firstChild.value = draft.join(", ");
      return;
    }
    $("sheet").innerHTML =
      "<table><thead><tr>" +
      labels.map((s) => "<th>" + s + "</th>").join("") +
      "<th></th></tr></thead><tbody>" +
      draft
        .map(
          (r, i) =>
            "<tr>" +
            r
              .map(
                (v, j) =>
                  "<td>" +
                  (v === null
                    ? "其余"
                    : `<input type="number" step="any" aria-label="第 ${i + 1} 行 ${labels[j]}" data-row="${i}" data-col="${j}" value="${v}">`) +
                  "</td>",
              )
              .join("") +
            `<td>${r[0] !== null && draft.length > 1 ? `<button class="flat" data-delete="${i}" aria-label="删除第 ${i + 1} 行">${icon("close")}</button>` : ""}</td></tr>`,
        )
        .join("") +
      "</tbody></table>";
  }
  aside.onclick = (e) => {
    const el = e.target.closest("[data-edit]");
    if (!el) return;
    editing = el.dataset.edit;
    draft = structuredClone(get(editing));
    if (editing === "hit.bins")
      draft = draft.map(([a, b, w]) => [+(100 * a).toFixed(8), +(100 * b).toFixed(8), w]);
    drawSheet();
    $("editor").showModal();
  };
  $("sheet").oninput = (e) => {
    const { row, col } = e.target.dataset;
    if (row != null) draft[row][col] = e.target.valueAsNumber;
  };
  $("sheet").onclick = (e) => {
    const b = e.target.closest("[data-delete]");
    if (b) {
      draft.splice(+b.dataset.delete, 1);
      drawSheet();
    }
  };
  $("append").onclick = () => {
    if (editing === "hit.matrix") draft.splice(-1, 0, [(draft.at(-2)?.[0] || 0) + 1024, 20, 20, 20, 20, 20]);
    else
      draft.push(
        editing === "arrival.segments"
          ? [5, 10]
          : editing === "hit.bins"
            ? [0, 100, 10]
            : [c.length.min, c.length.max, 10],
      );
    drawSheet();
  };
  $("cancel").onclick = () => $("editor").close();
  $("apply").onclick = () => {
    const old = get(editing),
      oldCount = c.count;
    try {
      let value = draft;
      if (!editors[editing][1])
        value = $("sheet")
          .firstChild.value.split(/[\s,，\[\]]+/)
          .filter(Boolean)
          .map(Number);
      if (editing === "hit.bins") value = draft.map(([a, b, w]) => [a / 100, b / 100, w]);
      if (editing === "arrival.timestamps_ms" && c.count) c.count = value.length;
      set(editing, value);
      validate(c);
      $("editor").close();
      form();
      refresh();
    } catch (e) {
      set(editing, old);
      c.count = oldCount;
      $("issue").textContent = e.message;
    }
  };

  // Chart primitives use the same samples as the exports. Hover targets carry exact counts.
  const colors = ["#326bf4", "#0baa9c", "#b3d2ff", "#8963eb"];
  const text = (x, y, s, align = "end") => `<text x="${x}" y="${y}" text-anchor="${align}">${s}</text>`;
  const line = (x, y, x1, y1) => `<path class="grid" d="M${x} ${y}L${x1} ${y1}"/>`;
  const rect = (x, y, w, h, color, rad = 2) =>
    `<rect x="${x}" y="${y}" width="${Math.max(0, w)}" height="${Math.max(0, h)}" rx="${rad}" fill="${color}"/>`;
  const box = (x, y, w, h, desc) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" class="hover" data-tip="${esc(desc)}"/>`;
  function svg(id, w, h, content, label) {
    $(id).innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}">${content}</svg>`;
  }
  const width = (id) => Math.max(260, $(id).clientWidth);
  function nice(x) {
    const power = 10 ** Math.floor(Math.log10(Math.max(1, x)));
    return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((i) => i * power >= x) * power;
  }
  const max = (xs) => xs.reduce((v, x) => Math.max(v, x), 0);
  const secs = (x) => +x.toFixed(3) + "s";
  function traffic() {
    const w = width("traffic"),
      left = 58,
      right = w - 12,
      H = 242,
      window = data.stats.window_s;
    const few = w < 500;
    const wanted = $("resolution").value === "auto" ? window / (few ? 26 : 65) : Number($("resolution").value);
    const targetBin = Number($("resolution").value);
    const unit = Math.max(
      targetBin ||
        [
          0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600, 1800,
          3600,
        ].find((x) => x >= wanted) ||
        Math.ceil(wanted),
      Math.ceil((window / Math.max(w, 1)) * 1000) / 1000,
    );
    if (targetBin && unit > targetBin) {
      $("resolution").value = "auto";
      notify("当前粒度太细，已按图宽自动分桶。");
      return traffic();
    }
    const total = Math.ceil(window / unit - 1e-10) || 1;
    const bins = Array.from({ length: total }, () => [0, 0, 0]);
    for (const r of data.rows) {
      const cell = bins[Math.min(total - 1, Math.floor(r.arrival_ms / (unit * 1000) + 1e-10))];
      cell[0]++;
      cell[1] += r.prefill_length;
      cell[2] += r.target_hit_length;
    }
    const dx = (right - left) / total,
      bar = Math.min(30, Math.max(0.7, dx * 0.73)),
      peak = nice(max(bins.map((r) => r[0]))),
      top = nice(max(bins.map((r) => r[1] + r[2])));
    let s = "";
    for (const [label, y, base, high] of [
      [`请求 / ${secs(unit)}`, 15, 102, peak],
      ["Tokens", 131, 218, top],
    ]) {
      s += text(2, y, label, "start");
      for (let i = 0; i <= 2; i++)
        s +=
          line(left, base - 37 * i, right, base - 37 * i) +
          text(left - 10, base - 37 * i + 4, short((high * i) / 2));
    }
    let points = [];
    bins.forEach(([count, q, h], i) => {
      const x = left + dx * (i + 0.5),
        y = 102 - (count / peak) * 74;
      points.push([x, y]);
      const qh = (q / top) * 74,
        hh = (h / top) * 74;
      s +=
        rect(x - bar / 2, 218 - qh - hh, bar, hh, colors[2], 1.4) +
        rect(x - bar / 2, 218 - qh, bar, qh, colors[1], 1);
    });
    const d = points.map(([x, y]) => x + " " + y).join("L");
    s += `<defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="#4286ff" stop-opacity=".25"/><stop offset="1" stop-color="#4286ff" stop-opacity=".02"/></linearGradient></defs>
    <path d="M${points[0][0]} 102L${d}L${points.at(-1)[0]} 102Z" fill="url(#fade)"/>
    <path d="M${d}" fill="none" stroke="${colors[0]}" stroke-width="2.2" stroke-linejoin="round"/>`;
    const tick = Math.max(1, Math.ceil(total / Math.floor((right - left) / 65)));
    bins.forEach(([count, q, h], i) => {
      const [x, y] = points[i];
      if (dx > 9) s += `<circle cx="${x}" cy="${y}" r="2.5" fill="${colors[0]}" stroke="white"/>`;
      if (i % tick === 0 && i < total - tick * 0.55) s += text(left + i * dx, 237, secs(i * unit), "middle");
      s += box(
        left + i * dx,
        17,
        dx,
        203,
        `${secs(i * unit)} – ${secs(Math.min(window, (i + 1) * unit))}\n${n(count)} 请求 · ${n(q + h)} tokens\n新增 ${n(q)} · 目标命中 ${n(h)}`,
      );
    });
    s += text(right, 237, secs(window));
    svg("traffic", w, H, s, "每桶请求数与新增、目标命中 token 堆叠图");
  }
  function bars(el, values, labels, descriptions, color) {
    const w = width(el),
      h = 182,
      bottom = 150,
      top = 16,
      left = 42,
      dx = (w - left - 6) / values.length,
      bw = Math.min(46, dx * 0.65);
    const peak = Math.max(3, nice(max(values)));
    let s = "";
    for (let j = 0; j < 4; j++) {
      const y = bottom - (j * (bottom - top)) / 3;
      s += line(left, y, w - 6, y) + text(left - 7, y + 4, short(Math.round((j * peak) / 3)));
    }
    values.forEach((v, i) => {
      const size = ((bottom - top) * v) / peak,
        x = left + dx * (i + 0.5);
      s += rect(x - bw / 2, bottom - size, bw, size, Array.isArray(color) ? color[i] : color, 3);
      if (dx > 38 || i % 2 === 0) s += text(x, bottom + 20, labels[i], "middle");
      s += box(x - dx / 2, 4, dx, bottom, descriptions[i]);
    });
    svg(el, w, h, s, el === "lhist" ? "不同长度上限的请求或 token 分布" : "目标命中率分布");
  }
  function heatAndDistributions() {
    const { rows, stats: st } = data;
    const high = Math.max(128, c.length.max);
    const cap = Math.ceil(Math.log2(high));
    const limits = Array.from(
      { length: Math.min(8, cap + 1) },
      (_, i) => 2 ** (cap - Math.min(8, cap + 1) + 1 + i),
    );
    const Ls = limits.map(() => 0),
      Ts = limits.map(() => 0),
      hits = [0, 0, 0, 0, 0, 0],
      matrix = limits.map(() => [0, 0, 0, 0, 0, 0]);
    const hitlabels = ["0%", "≤20%", "≤40%", "≤60%", "≤80%", "≤100%"];
    const ls = limits.map((v) => (v >= 1024 ? v / 1024 + "K" : String(v)));
    for (const r of rows) {
      const i = limits.findIndex((x) => r.input_length <= x),
        j = Math.ceil((5 * r.target_hit_length) / r.input_length);
      Ls[i]++;
      Ts[i] += r.input_length;
      hits[j]++;
      matrix[i][j]++;
    }
    const bin = (i) => (i ? n(limits[i - 1] + 1) : "1") + " – " + n(limits[i]);
    const hitbin = (j) => (j ? "(" + (j - 1) * 20 + "%, " + j * 20 + "%]" : "0%");
    bars(
      "lhist",
      mode === "count" ? Ls : Ts,
      ls,
      Ls.map(
        (x, i) =>
          `L ${bin(i)}\n${n(x)} 请求 · ${pc(x / rows.length)}\n${n(Ts[i])} tok · ${pc(Ts[i] / st.input_tokens)}`,
      ),
      colors[0],
    );
    bars(
      "hhist",
      hits,
      hitlabels,
      hits.map((v, j) => `命中率 ${hitbin(j)}\n${n(v)} 请求 · ${pc(v / rows.length)}`),
      ["#a0aec4", ...Array(5).fill(colors[1])],
    );
    $("cold").textContent = "零命中 " + pc(hits[0] / rows.length);
    $("lstats").innerHTML = ["p50", "p95", "p99"]
      .map((k) => `<span>${k.toUpperCase()} <b>${n(st.input_length[k])}</b></span>`)
      .join("");
    $("hstats").innerHTML =
      `<span>命中请求占比 <b>${pc(st.request_hit_rate)}</b></span><span>命中 Token 占比 <b>${pc(st.token_hit_rate)}</b></span>`;
    const peak = max(matrix.flat());
    $("matrix").innerHTML =
      "<span>L ≤</span>" +
      hitlabels.map((v) => "<span>" + v + "</span>").join("") +
      matrix
        .map(
          (row, i) =>
            "<span>" +
            ls[i] +
            "</span>" +
            row
              .map((v, j) => {
                const f = Math.sqrt(v / peak);
                return `<b style="background:rgba(43,101,241,${0.04 + 0.96 * f});color:${f > 0.58 ? "white" : v ? "#184492" : "#8696af"}" data-tip="L ${bin(i)} · ${hitbin(j)}&#10;${v} 请求">${v || "·"}</b>`;
              })
              .join(""),
        )
        .join("");
  }
  function scatter() {
    const w = width("scatter"),
      h = 250,
      left = 51,
      bottom = 221,
      end = w - 12,
      maxL = nice(max(data.rows.map((r) => r.input_length))),
      duration = data.stats.window_s;
    let s = text(5, 16, "L", "start");
    for (let i = 0; i <= 4; i++)
      s +=
        line(left, bottom - i * 50, end, bottom - i * 50) +
        text(left - 8, bottom - i * 50 + 4, short((maxL * i) / 4));
    for (let i = 0; i <= 4; i++)
      s += text(left + ((end - left) * i) / 4, 243, secs((duration * i) / 4), i === 4 ? "end" : "middle");
    const stride = Math.ceil(data.rows.length / 2400);
    for (let i = 0; i < data.rows.length; i += stride) {
      const r = data.rows[i],
        x = left + (r.arrival_ms / 1000 / duration) * (end - left),
        y = bottom - (200 * r.input_length) / maxL,
        f = r.target_hit_ratio;
      s += `<circle cx="${x}" cy="${y}" r="3.1" fill="rgb(${Math.round(57 - 50 * f)},${Math.round(102 + 67 * f)},${Math.round(247 - 108 * f)})" fill-opacity=".69" data-tip="${r.request_id} · ${n(r.arrival_ms)} ms&#10;L ${n(r.input_length)} · H ${n(r.target_hit_length)} · Q ${n(r.prefill_length)}"/>`;
    }
    if (stride > 1) s += text(end, 12, "每 " + stride + " 条抽样 1 条");
    svg("scatter", w, h, s, "按到达时间排列的输入长度散点");
  }
  function charts() {
    if (!data) return;
    traffic();
    heatAndDistributions();
    scatter();
  }
  $("resolution").onchange = () => data && traffic();
  $("lenView").onclick = (e) => {
    if (!e.target.dataset.v) return;
    mode = e.target.dataset.v;
    $$("button", $("lenView")).forEach((b) => b.classList.toggle("on", b.dataset.v === mode));
    if (data) heatAndDistributions();
  };
  let previousWidth = 0;
  new ResizeObserver((entries) => {
    const w = entries[0].contentRect.width;
    if (w !== previousWidth) {
      previousWidth = w;
      charts();
    }
  }).observe($("preview"));
  document.addEventListener("pointermove", (e) => {
    const el = e.target.closest("[data-tip]"),
      tip = $("tooltip");
    if (!el) {
      tip.hidden = true;
      return;
    }
    tip.hidden = false;
    tip.textContent = el.dataset.tip;
    tip.style.left = Math.max(4, Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 10)) + "px";
    tip.style.top = Math.max(5, Math.min(e.clientY + 10, innerHeight - tip.offsetHeight - 8)) + "px";
  });
  window.addEventListener("scroll", () => ($("tooltip").hidden = true), true);

  const columns = {
    request_id: "请求 ID",
    arrival_ms: "到达 ms",
    input_length: "输入 L",
    target_hit_length: "目标 H",
    prefill_length: "新增 Q",
    target_hit_ratio: "命中率",
    prefix_id: "前缀",
    session_id: "会话",
    turn_id: "轮次",
  };
  function table() {
    if (!data) return;
    const filter = $("query").value.trim().toLowerCase();
    const rows = data.rows.filter((r) => r.request_id.includes(filter));
    rows.sort(
      (a, b) =>
        direction *
        (sortKey === "request_id" ? a.request_id.localeCompare(b.request_id) : a[sortKey] - b[sortKey]),
    );
    const pages = Math.max(1, Math.ceil(rows.length / 12));
    page = Math.max(0, Math.min(page, pages - 1));
    $("found").textContent = n(rows.length) + " 条";
    $("cols").innerHTML =
      "<tr>" +
      Object.entries(columns)
        .map(
          ([key, label]) =>
            `<th><button data-sort="${key}">${label}${sortKey === key ? (direction === 1 ? " ↑" : " ↓") : ""}</button></th>`,
        )
        .join("") +
      "</tr>";
    $("rows").innerHTML =
      rows
        .slice(page * 12, page * 12 + 12)
        .map(
          (r) =>
            "<tr>" +
            Object.keys(columns)
              .map(
                (k) =>
                  "<td>" +
                  (r[k] == null
                    ? "—"
                    : k === "request_id"
                      ? r[k]
                      : k === "target_hit_ratio"
                        ? pc(r[k])
                        : k === "arrival_ms"
                          ? r[k].toFixed(3)
                          : n(r[k])) +
                  "</td>",
              )
              .join("") +
            "</tr>",
        )
        .join("") || '<tr><td colspan="9">没有匹配的请求</td></tr>';
    $("prev").disabled = !page;
    $("next").disabled = page >= pages - 1;
    $("page").textContent = page + 1 + " / " + pages;
  }
  $("prev").onclick = () => {
    page--;
    table();
  };
  $("next").onclick = () => {
    page++;
    table();
  };
  $("query").oninput = () => {
    page = 0;
    table();
  };
  $("cols").onclick = (e) => {
    const key = e.target.dataset.sort;
    if (!key) return;
    direction = sortKey === key ? -direction : 1;
    sortKey = key;
    page = 0;
    table();
  };
  function refresh() {
    clearTimeout(timer);
    timer = null;
    try {
      data = generate(c);
      page = 0;
      const { stats: s } = data;
      $("warning").hidden = true;
      $("output").hidden = false;
      $("status").textContent = n(s.requests) + " 条请求 · " + n(s.window_s) + " s";
      const items = [
        ["time", "平均 QPS", n(s.avg_qps), "单秒峰值 " + n(s.peak_in_1s) + " 条"],
        ["tokens", "输入 Tokens", n(s.input_tokens), "L 中位数 " + n(s.input_length.p50)],
        ["power", "目标新增 Tokens", n(s.prefill_tokens), "Q 中位数 " + n(s.prefill_length.p50)],
        ["hit", "Token 命中率", pc(s.token_hit_rate), "目标命中 " + n(s.target_hit_tokens)],
      ];
      $("metrics").innerHTML = items
        .map(
          ([ico, label, value, sub]) =>
            `<div class="card"><span>${icon(ico)}${label}</span><strong>${value}</strong><small>${sub}</small></div>`,
        )
        .join("");
      const capped = data.rows.filter((r) => r.requested_hit_length !== r.target_hit_length).length;
      const large = s.input_tokens + s.prefix_tokens > 16000000 || c.length.max > 1000000;
      const overLimit = data.rows.filter((r) => r.input_length > 16384).length;
      $("note").innerHTML =
        icon("info") +
        `<div><b>${modes.cache[c.cache.mode]}</b>　${c.cache.mode === "pool" ? "使用 " + s.prefix_count + " 个前缀，另附 " + n(s.prefix_tokens) + " 个预热 token。" : c.cache.mode === "session" ? "同一会话复用前一轮的实际输入前缀，首轮冷启动。" : "目标命中仅写入元数据，独立 token 不提供指定前缀。"}${n(capped)} 条请求经过块对齐或可用历史限制。命中率是目标值，实际结果以运行器统计为准。${overLimit ? "<br><b>长度提醒</b>　" + n(overLimit) + " 条超过参考实验 v2 的 max_length 16,384，请核对本次运行器上限。" : ""}${large ? "<br>数据量较大，请导出配置并使用 Python 流式生成。" : ""}</div>`;
      charts();
      table();
    } catch (e) {
      data = null;
      $("output").hidden = true;
      $("warning").hidden = false;
      $("status").textContent = "预览暂停";
      $("warning").textContent = e.message;
    }
  }
  function menu(on) {
    $("menu").hidden = !on;
    $("more").setAttribute("aria-expanded", on);
  }
  $("more").onclick = () => menu($("menu").hidden);
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".split")) menu(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      menu(false);
      $("notice").hidden = true;
    }
  });
  async function download(key) {
    menu(false);
    if (busy) return;
    if (timer) refresh();
    try {
      validate(c);
      if (key !== "config" && !data) throw Error($("warning").textContent);
      busy = true;
      $("zip").disabled = true;
      notify("正在准备本地文件…", 0);
      await downloadWorkload(key, structuredClone(c), data, (msg) => notify("正在生成 " + msg, 0));
      notify("文件已生成，请查看浏览器下载列表。");
    } catch (e) {
      notify(e.message, 6000);
    } finally {
      busy = false;
      $("zip").disabled = false;
    }
  }
  $("config").onclick = () => download("config");
  $("zip").onclick = () => download("zip");
  $$("[data-export]").forEach((b) => (b.onclick = () => download(b.dataset.export)));
  form();
  refresh();
})();
