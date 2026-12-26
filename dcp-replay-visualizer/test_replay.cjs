// Run with Node.js 18+ from this folder. No package installation is required.
const assert = require("node:assert/strict");
global.window = global;
require("./data_v2.js");
const M = require("./model.js");
require("./import.js");
const raw = window.REPLAY_DEFAULT_RAW;
const encode = rows => rows.map(r=>JSON.stringify(r)).join("\n");
const files = [
  {name:"trace.jsonl", text:encode(raw.trace)},
  ...Object.entries(raw.runs).map(([name,run])=>({name:name+".jsonl",text:encode(run.events)}))
].reverse();
const bundle = M.buildBundle(raw);
const imported = M.buildBundle(ReplayImport.parse(files));
assert.deepEqual(imported.strategies,bundle.strategies);
assert.deepEqual(imported.trace,bundle.trace);
assert.deepEqual(imported.missingStrategies,[]);
assert.deepEqual(imported.warnings,[]);
const times = new Set([0,bundle.maxMs,...bundle.trace.sorted.map(r=>r.arrival_ms)]);
for (const s of bundle.strategies) {
  for (const e of s.epochs) {
    times.add(e.dispatch_ms);
    times.add(e.drain_ms);
    assert.equal(e.groups.length*e.width,8);
    assert.equal(e.receiptsArr.length,8);
    for (const receipt of e.receiptsArr) {
      times.add(receipt.ready_ms);
      assert.equal(receipt.rank%e.width,receipt.lane);
      if (receipt.lane) assert.deepEqual(receipt.tokens,[]);
    }
  }
}
for (const t of times) for (const s of bundle.strategies) {
  const state = M.stateAt(s,bundle.trace,t);
  const all = [state.current,state.waiting,state.future,state.done].flat();
  assert.equal(all.length,bundle.trace.totalRequests);
  assert.equal(new Set(all.map(row=>row.id)).size,all.length);
  assert(state.waiting.every(row=>row.arrival_ms<=t+1e-9));
  assert(state.future.every(row=>row.arrival_ms>t));
  assert(state.activeRanks>=0 && state.activeRanks<=8);
  assert(state.epochFraction>=0 && state.epochFraction<=1);
}
function invalid(edit,pattern) {
  const other=structuredClone(files);
  const rows=other[0].text.split("\n").map(JSON.parse);
  edit(rows);
  other[0].text=encode(rows);
  assert.throws(()=>ReplayImport.parse(other),pattern);
}
invalid(rows=>rows.find(r=>r.event==="summary").digest="different",/digest 不一致/);
invalid(rows=>delete rows.find(r=>r.event==="receipt").rows,/rows/);
invalid(rows=>rows.splice(rows.findIndex(r=>r.event==="receipt"),1),/缺少 receipt/);
invalid(rows=>delete rows.find(r=>r.event==="plan").groups,/groups/);
assert.throws(()=>ReplayImport.parse(files.slice(1)),/6 个/);
assert.throws(()=>ReplayImport.parse([...files.slice(0,-1),{name:"broken.jsonl",text:'{'}]),/第 1 行/);
const broken=structuredClone(files);
broken.at(-1).text=encode([{id:"test",arrival_ms:0}]);
assert.throws(()=>ReplayImport.parse(broken),/length/);
console.log("PASS", bundle.strategies.length, "strategies,",times.size,"event times, import round trip and error handling");
