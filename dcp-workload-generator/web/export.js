// Small offline ZIP writer (stored entries, CRC-32). Large experiments use generate.py.
(function (root) {
  "use strict";
  const encoder = new TextEncoder();
  const names = {
    trace: "trace.jsonl",
    pool: "prefix_pool.jsonl",
    meta: "trace_meta.jsonl",
    csv: "preview.csv",
    stats: "workload_stats.json",
    config: "workload_config.json",
  };
  const lookup = Uint32Array.from({ length: 256 }, (_, i) => {
    for (let j = 0; j < 8; j++) i = i & 1 ? (i >>> 1) ^ 0xedb88320 : i >>> 1;
    return i >>> 0;
  });
  function header(fields) {
    const bytes = new Uint8Array(fields.reduce((n, [len]) => n + len, 0)),
      v = new DataView(bytes.buffer);
    let p = 0;
    for (const [len, x] of fields) {
      v[len === 2 ? "setUint16" : "setUint32"](p, x, true);
      p += len;
    }
    return bytes;
  }
  function pack(files) {
    let offset = 0;
    const local = [],
      central = [];
    for (const { key, parts, checksum, size } of files) {
      const name = encoder.encode(names[key]);
      const shared = [
        [2, 20],
        [2, 0],
        [2, 0],
        [2, 0],
        [2, 33],
        [4, checksum],
        [4, size],
        [4, size],
        [2, name.length],
        [2, 0],
      ];
      const head = header([[4, 0x04034b50], ...shared]);
      central.push(
        header([[4, 0x02014b50], [2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]),
        name,
      );
      local.push(head, name, ...parts);
      offset += head.length + name.length + size;
    }
    const length = central.reduce((n, a) => n + a.length, 0);
    const end = header([
      [4, 0x06054b50],
      [2, 0],
      [2, 0],
      [2, files.length],
      [2, files.length],
      [4, length],
      [4, offset],
      [2, 0],
    ]);
    return new Blob([...local, ...central, end], { type: "application/zip" });
  }
  function* lines(key, c, data) {
    if (key === "config" || key === "stats")
      yield JSON.stringify(key === "config" ? c : data.stats, null, 2) + "\n";
    else if (key === "trace" || key === "pool") yield* Engine.traceLines(c, data, key === "pool");
    else if (key === "meta") for (const row of data.rows) yield JSON.stringify(row) + "\n";
    else {
      yield Object.keys(data.rows[0]).join(",") + "\r\n";
      for (const row of data.rows) yield Object.values(row).join(",") + "\r\n";
    }
  }
  function save(name, blob) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  async function download(format, c, data, progress) {
    const all = format === "zip";
    const keys = all ? Object.keys(names) : [format];
    if (keys.some((x) => x === "trace" || x === "pool")) {
      const size =
        (keys.includes("trace") ? data.stats.input_tokens : 0) +
        (keys.includes("pool") ? data.stats.prefix_tokens : 0);
      if (size > 16000000 || c.length.max > 1000000)
        throw Error("数据量较大，请导出配置，用 Python 流式生成。");
    }
    const files = [];
    for (const key of keys) {
      const parts = [];
      let size = 0,
        crc = -1,
        chunk = "",
        stamp = performance.now(),
        i = 0;
      const flush = () => {
        const a = encoder.encode(chunk);
        chunk = "";
        if (all) for (const byte of a) crc = (crc >>> 8) ^ lookup[(crc ^ byte) & 255];
        parts.push(a);
        size += a.length;
      };
      for (const line of lines(key, c, data)) {
        chunk += line;
        i++;
        if (chunk.length >= 512000) flush();
        if (performance.now() - stamp > 45) {
          progress(names[key] + " · " + i + " 行");
          await new Promise((r) => setTimeout(r, 0));
          stamp = performance.now();
        }
      }
      flush();
      files.push({ key, parts, size, checksum: (crc ^ -1) >>> 0 });
    }
    if (all) save("workload_" + c.preset + "_" + c.seed + ".zip", pack(files));
    else save(names[format], new Blob(files[0].parts, { type: "application/octet-stream" }));
  }
  root.downloadWorkload = download;
})(globalThis);
