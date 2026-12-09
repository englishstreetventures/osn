import type { EngineInterface } from "claude-code";

export const MAIN = "refs/remotes/origin/main";

export type Spawned =
  | { kind: "exited"; exitCode: number; stdout: string; stderr: string }
  | { kind: "timed-out" }
  | { kind: "could-not-start" };

export type SpawnInit = { timeoutMs: number; cwd: string; stdin?: string };

export async function spawn(
  $: EngineInterface,
  argv: readonly string[],
  init: SpawnInit,
): Promise<Spawned> {
  const startedAt = await $.clock.now();
  try {
    const { exitCode, stdout, stderr } = await $.process.run(argv, init);
    return { kind: "exited", exitCode, stdout, stderr };
  } catch {
    const elapsed = (await $.clock.now()) - startedAt;
    return elapsed >= init.timeoutMs ? { kind: "timed-out" } : { kind: "could-not-start" };
  }
}

export const printable = (text: string) =>
  [...text]
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code >= 0x20 && (code < 0x7f || code > 0x9f);
    })
    .join("");

export const firstLine = (text: string) =>
  printable(
    text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "",
  )
    .trim()
    .slice(0, 200);

export async function git($: EngineInterface, cwd: string, ...args: string[]) {
  try {
    const { exitCode, stdout } = await $.process.run(["git", ...args], { cwd, timeoutMs: 10_000 });
    return exitCode === 0 ? stdout.trim() : null;
  } catch {
    return null;
  }
}
