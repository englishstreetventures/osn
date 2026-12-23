// watch.mjs <port> <out file>: attach to every page, beat once a second, dump JS stacks of a page that stops answering.
import { appendFileSync } from "node:fs";
const [, , port, out] = process.argv;
const say = (s) => { console.log(s); appendFileSync(out, `${s}\n`); };
const seen = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function attach(t) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0, paused, open = true, dumped = false; const wait = new Map();
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onclose = () => { open = false; };
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { wait.get(d.id)?.(d); wait.delete(d.id); } else if (d.method === "Debugger.paused") { if (paused) paused(d.params); else send("Debugger.resume"); } };
  const send = (method, params = {}, ms = 5000) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => r({ timeout: true }), ms); });
  await send("Debugger.enable"); 
  while (open) {
    await sleep(1000);
    const beat = await send("Runtime.evaluate", { expression: "1" }, 12000);
    if (!beat.timeout || !open || dumped) continue;
    dumped = true; say(`STUCK ${t.url.slice(-40)}`);
    for (let k = 0; k < 14; k++) {
      const p = new Promise((r) => { paused = r; setTimeout(() => r(null), 5000); });
      send("Debugger.pause"); const s = await p; paused = undefined;
      if (!s) { say("no pause: stuck outside JS"); continue; }
      say(`--- stack ${k}${s.asyncStackTrace ? " (async parent below)" : ""}`);
      for (const f of s.callFrames.slice(0, 40)) {
        const file = f.url.split("?")[0].split("/").slice(-2).join("/");
        let vars = "";
        if (/window-list|window-virtualizer|virtual-core/.test(f.url) && k < 8) {
          const local = f.scopeChain.find((c) => c.type === "local");
          if (local) { const g = await send("Runtime.getProperties", { objectId: local.object.objectId, ownProperties: true });
            vars = (g.result?.result ?? []).filter((v) => ["number", "string", "boolean"].includes(v.value?.type)).map((v) => `${v.name}=${String(v.value.value).slice(0, 60)}`).join(" "); }
        }
        say(`   ${f.functionName || "(anon)"} ${file}:${f.location.lineNumber + 1} ${vars}`);
      }
      for (let a = s.asyncStackTrace, n = 0; a && n < 2; a = a.parent, n++) say(`   async ${a.description}: ${a.callFrames.slice(0, 6).map((f) => f.functionName).join(" < ")}`);
      await send("Debugger.resume"); await sleep(37 + k * 13);
    }
    say("DONE");
  }
}
for (;;) {
  try { for (const t of await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) if (t.type === "page" && t.webSocketDebuggerUrl && !seen.has(t.id)) { seen.add(t.id); attach(t).catch((e) => say(`attach ${e}`)); } } catch {}
  await sleep(300);
}
