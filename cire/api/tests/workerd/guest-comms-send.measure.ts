import type { SendCost } from "./fixtures/guest-comms-send.worker";
import { bootGuestCommsSend } from "./guest-comms-send";

const RUNS = 7;
const SAMPLE_US = 100;
const LONGEST_RUNNING_GAP_US = 1000;

interface CpuProfile {
  readonly nodes: readonly {
    readonly id: number;
    readonly callFrame: { readonly functionName: string };
  }[];
  readonly samples: readonly number[];
  readonly timeDeltas: readonly number[];
}

async function inspector(url: string) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", reject);
  });
  const waiting = new Map<number, (result: unknown) => void>();
  socket.addEventListener("message", ({ data }) => {
    const { id, result } = JSON.parse(String(data)) as { id?: number; result: unknown };
    if (id !== undefined) waiting.get(id)?.(result);
  });
  let last = 0;
  return {
    call: <T>(method: string, params: object = {}) =>
      new Promise<T>((resolve) => {
        last += 1;
        waiting.set(last, (result) => resolve(result as T));
        socket.send(JSON.stringify({ id: last, method, params }));
      }),
    close: () => socket.close(),
  };
}

function cpuMs(profile: CpuProfile): number {
  const idle = new Set(
    profile.nodes.filter((n) => n.callFrame.functionName === "(idle)").map((n) => n.id),
  );
  const us = profile.samples.reduce((sum, id, i) => {
    const gap = profile.timeDeltas[i] ?? 0;
    return idle.has(id) ? sum : sum + (gap > LONGEST_RUNNING_GAP_US ? SAMPLE_US : gap);
  }, 0);
  return us / 1000;
}

function workerdCpuMs(): number {
  const time = new TextDecoder()
    .decode(Bun.spawnSync(["ps", "-o", "time=", "-p", workerdPid]).stdout)
    .trim();
  return time.split(/[:-]/).reduce((sum, part) => sum * 60 + Number(part), 0) * 1000;
}

const median = (values: readonly number[]): number =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;
const ms = (value: number): number => Math.round(value * 10) / 10;

const { mf, seed, send } = await bootGuestCommsSend({ inspect: true });
const workerdPid = new TextDecoder()
  .decode(Bun.spawnSync(["pgrep", "-P", String(process.pid), "workerd"]).stdout)
  .trim()
  .split("\n")
  .at(-1)!;
const base = await mf.getInspectorURL();
const targets = (await (await fetch(`http://${base.host}/json`)).json()) as readonly {
  readonly title?: string;
  readonly webSocketDebuggerUrl: string;
}[];
const cdp = await inspector(targets[0]!.webSocketDebuggerUrl);
await cdp.call("Profiler.enable");
await cdp.call("Profiler.setSamplingInterval", { interval: SAMPLE_US });

const sendTo = async (weddingId: string, seats: number, confirmed: boolean): Promise<SendCost> => {
  const report = await send(weddingId);
  const sent = report.results[confirmed ? "save_the_date/sent" : "address_confirmation/sent"];
  if (sent !== seats) throw new Error(`${weddingId} sent ${sent} of ${seats}`);
  return report.d1;
};

const rows: object[] = [];
for (const confirmed of [false, true]) {
  for (const seats of [100, 200, 1000]) {
    const weddingOf = (pass: string, i: number) =>
      `wed_${confirmed ? "mail" : "ask"}_${seats}_${pass}_${i}`;
    const cpu: number[] = [];
    let cost: SendCost | undefined;
    for (let i = 0; i < RUNS; i += 1) {
      await seed(weddingOf("profiled", i), seats, confirmed);
      await cdp.call("Profiler.start");
      cost = await sendTo(weddingOf("profiled", i), seats, confirmed);
      cpu.push(cpuMs((await cdp.call<{ profile: CpuProfile }>("Profiler.stop")).profile));
    }
    for (let i = 0; i < RUNS; i += 1) await seed(weddingOf("whole", i), seats, confirmed);
    const before = workerdCpuMs();
    for (let i = 0; i < RUNS; i += 1) await sendTo(weddingOf("whole", i), seats, confirmed);
    rows.push({
      what: confirmed ? "mails" : "asks",
      seats,
      firstMs: ms(cpu[0]!),
      medianMs: ms(median(cpu)),
      mostMs: ms(Math.max(...cpu)),
      withD1Ms: ms((workerdCpuMs() - before) / RUNS),
      ...cost,
    });
  }
}
process.stdout.write(`${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
cdp.close();
await mf.dispose();
process.exit(0);
