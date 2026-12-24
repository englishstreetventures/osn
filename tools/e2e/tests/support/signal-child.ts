import { writeFileSync } from "node:fs";

import { startProcess, stopOnSignal, type Started } from "../../src/processes";

const pidFile = process.argv[2] ?? "";
const procs: Started[] = [];
const tornDown = process.argv[3];
stopOnSignal(procs, async () => {
  if (tornDown === undefined) return;
  process.stdout.write("tearing down\n");
  await Bun.stdin.text();
  writeFileSync(tornDown, "done");
});
const sleeper = startProcess({
  name: "runner",
  command: ["sleep", "30"],
  cwd: process.cwd(),
  env: { PATH: process.env["PATH"] ?? "" },
});
procs.push(sleeper);
writeFileSync(pidFile, String(sleeper.child.pid));
process.stdout.write("ready\n");
await sleeper.exited;
