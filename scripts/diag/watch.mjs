// watch.mjs <port> <out>: beat every page once a second; when one stops answering, record what its renderer is doing.
import { execSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
const [, , port, out] = process.argv;
const base = `http://127.0.0.1:${port}`;
const say = (s) => appendFileSync(out, `${s}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (c) => { try { return execSync(c, { encoding: "utf8", timeout: 60000, maxBuffer: 5e7, stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return `(${e.message.slice(0, 200)}) ${String(e.stdout ?? "").slice(0, 20000)}`; } };
const list = async () => { try { return await (await fetch(`${base}/json/list`)).json(); } catch { return []; } };
async function connect(url, onEvent) {
  const ws = new WebSocket(url); let id = 0; const wait = new Map(); const c = { open: true };
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onclose = () => { c.open = false; };
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { wait.get(d.id)?.(d); wait.delete(d.id); } else onEvent?.(d); };
  c.send = (method, params = {}, ms = 10000) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => r({ timeout: true }), ms); });
  return c;
}
let browser, events = [], traceDone, reported = false;
async function trace() {
  const v = await (await fetch(`${base}/json/version`)).json();
  browser = await connect(v.webSocketDebuggerUrl, (d) => {
    if (d.method === "Tracing.dataCollected") for (const e of d.params.value) events.push(e);
    if (d.method === "Tracing.tracingComplete") traceDone?.();
  });
  events = [];
  const r = await browser.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { recordMode: "recordContinuously", includedCategories: ["cc", "viz", "benchmark", "devtools.timeline", "toplevel", "gpu", "blink", "blink.animations", "disabled-by-default-cc.debug", "disabled-by-default-cc.debug.scheduler", "disabled-by-default-devtools.timeline"], traceBufferSizeInKb: 1500000 } });
  if (r.error) say(`trace start: ${JSON.stringify(r.error)}`);
}
async function report(t, c, last) {
  if (reported) return; reported = true;
  say(`STUCK ${t.url.slice(-40)} last beat: ${last}`);
  let paused = false; c.onPause = () => { paused = true; }; c.send("Debugger.pause"); await sleep(4000); say(`JS pause: ${paused}`);
  const a = sh("ps -eLo pid,tid,pcpu,stat,time,wchan:28,comm | grep -iE 'chrome|headless' ").split("\n");
  await sleep(3000);
  const b = sh("ps -eLo pid,tid,time,comm | grep -iE 'chrome|headless'");
  say("--- renderers"); say(sh("ps -eo pid,pcpu,time,stat,args | grep -- '--type=' | grep -v grep | cut -c1-110"));
  say("--- main and compositor threads"); say(a.filter((l) => { const [pid, tid] = l.trim().split(/\s+/); return pid === tid || /Compositor|VizCom/.test(l); }).join("\n"));
  say("--- time 3 s on"); say(b.split("\n").filter((l) => { const [pid, tid] = l.trim().split(/\s+/); return pid === tid; }).join("\n"));
  const p = new Promise((r) => { traceDone = r; setTimeout(r, 25000); }); browser?.send("Tracing.end"); await p;
  const end = events.reduce((m, e) => Math.max(m, e.ts || 0), 0);
  const names = new Map(events.filter((e) => e.name === "thread_name").map((e) => [`${e.pid}/${e.tid}`, e.args.name]));
  const by = new Map();
  for (const e of events) { if (e.ph === "M") continue; const k = `${e.pid}/${e.tid}`; (by.get(k) ?? by.set(k, []).get(k)).push(e); }
  say(`--- trace: ${events.length} events over ${((end - events.reduce((m, e) => (e.ts ? Math.min(m, e.ts) : m), Infinity)) / 1e6).toFixed(1)}s`);
  const line = (e) => `    ${((end - e.ts) / 1e6).toFixed(4)}s ago ${e.ph} ${e.name} dur=${((e.dur || 0) / 1e3).toFixed(2)}ms ${JSON.stringify(e.args ?? {}).slice(0, 1500)}`;
  for (const [k, es] of by) {
    es.sort((x, y) => x.ts - y.ts);
    const l = es.at(-1); if (l.name !== "LayerTreeHost::WaitForCommitCompletion" || l.ph !== "B") continue;
    const pid = k.split("/")[0];
    writeFileSync(`${out}.${pid}.json.gz`, gzipSync(events.filter((e) => e.ph === "M" || (e.ts > l.ts - 1200000 && e.ts < l.ts + 150000 && (String(e.pid) === pid || !es.length))).map((e) => JSON.stringify(e)).join("\n")));
    say(`BLOCKED main ${k}, for ${((end - l.ts) / 1e6).toFixed(1)}s`);
    say(es.slice(-60).filter((e) => !/UpdateStyle|ForcedStyle|UpdateCounters/.test(e.name)).slice(-14).map(line).join("\n"));
    for (const [k2, es2] of by) { if (!k2.startsWith(`${pid}/`) || k2 === k) continue; es2.sort((x, y) => x.ts - y.ts);
      const after = es2.filter((e) => e.ts > l.ts); const count = {}; for (const e of after) count[`${e.ph} ${e.name}`] = (count[`${e.ph} ${e.name}`] ?? 0) + 1;
      say(`  thread ${k2} ${names.get(k2)}: ${after.length} events since the block ${JSON.stringify(count).slice(0, 1800)}`);
      if (/Compositor/.test(names.get(k2) ?? "")) { say("   around the block:"); say(es2.filter((e) => e.ts > l.ts - 25000 && e.ts < l.ts + 40000).slice(0, 90).map((e) => line(e).slice(0, 420)).join("\n")); say("   last, in full:"); say(es2.slice(-12).map(line).join("\n")); } }
  }
  for (const pid of new Set(a.filter((l) => { const [x, y] = l.trim().split(/\s+/); return x === y; }).map((l) => l.trim().split(/\s+/)[0]))) {
    if (!sh(`tr '\\0' ' ' </proc/${pid}/cmdline`).includes("--type=renderer")) continue;
    say(`--- gdb ${pid}`); say(sh(`sudo gdb -p ${pid} -batch -ex 'thread apply 1 bt 40' 2>/dev/null | grep '^#' | cut -c1-200`));
  }
  say("DONE");
}
const seen = new Set();
async function attach(t) {
  const c = await connect(t.webSocketDebuggerUrl, (d) => { if (d.method === "Debugger.paused") { c.onPause?.(); c.send("Debugger.resume"); } });
  await c.send("Debugger.enable"); let last = "", missed = 0;
  while (c.open) {
    await sleep(1000);
    const beat = await c.send("Runtime.evaluate", { expression: "[...document.querySelectorAll('iframe')].map(f=>{const w=f.contentWindow,d=w.document.documentElement;return w.innerWidth+'x'+w.innerHeight+' y='+w.scrollY+' of '+d.scrollHeight}).join(' | ')" }, 10000);
    if (!beat.timeout) { missed = 0; last = `${new Date().toISOString()} ${beat.result?.result?.value}`; continue; }
    missed += 1; const now = (await list()).find((x) => x.id === t.id);
    if (missed >= 2 && now && c.open) { await report(now, c, last); return; }
  }
}
for (;;) {
  if (!browser?.open && !reported) await trace().catch(() => {});
  for (const t of await list()) if (t.type === "page" && t.webSocketDebuggerUrl && !seen.has(t.id)) { seen.add(t.id); attach(t).catch(() => {}); }
  await sleep(300);
}
