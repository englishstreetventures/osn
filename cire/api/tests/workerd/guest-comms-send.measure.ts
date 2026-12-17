import { cpuProfiler, median, ms } from "./cpu-profile";
import type { SendCost } from "./fixtures/guest-comms-send.worker";
import { bootGuestCommsSend } from "./guest-comms-send";

const RUNS = 7;

function workerdCpuMs(): number {
  const time = new TextDecoder()
    .decode(Bun.spawnSync(["ps", "-o", "time=", "-p", workerdPid]).stdout)
    .trim();
  return time.split(/[:-]/).reduce((sum, part) => sum * 60 + Number(part), 0) * 1000;
}

const { mf, posted, seed, send } = await bootGuestCommsSend({ inspect: true });
const workerdPid = new TextDecoder()
  .decode(Bun.spawnSync(["pgrep", "-P", String(process.pid), "workerd"]).stdout)
  .trim()
  .split("\n")
  .at(-1)!;
const profiler = await cpuProfiler(mf);

const sendTo = async (weddingId: string, seats: number): Promise<SendCost> => {
  posted.length = 0;
  const report = await send(weddingId);
  const sent = posted.flat().length;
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
      cpu.push(
        await profiler.profile(async () => {
          cost = await sendTo(weddingOf("profiled", i), seats);
        }),
      );
    }
    for (let i = 0; i < RUNS; i += 1) await seed(weddingOf("whole", i), seats, confirmed);
    const before = workerdCpuMs();
    for (let i = 0; i < RUNS; i += 1) await sendTo(weddingOf("whole", i), seats);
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
profiler.close();
await mf.dispose();
process.exit(0);
