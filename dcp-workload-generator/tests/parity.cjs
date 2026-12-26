// Node is only used for optional parity tests. The generator page has no runtime dependencies.
const fs = require("fs");
global.spec = require("../presets.json");
require("../web/engine.js");
const tests = JSON.parse(fs.readFileSync(0, "utf8"));
for (const [preset, patch] of tests) {
  const c = Engine.configFor(preset, patch);
  const data = Engine.generate(c);
  const sample = { stats: data.stats, rows: data.rows };
  if (data.stats.input_tokens < 250000) {
    sample.trace = [...Engine.traceLines(c, data)].map((s) => JSON.parse(s));
    sample.pool = [...Engine.traceLines(c, data, true)].map((s) => JSON.parse(s));
  }
  console.log(JSON.stringify(sample));
}
