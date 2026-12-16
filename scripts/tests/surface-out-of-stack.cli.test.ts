import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

setDefaultTimeout(15_000);

const SCRIPT = join(import.meta.dir, "..", "surface-out-of-stack.sh");

const scratch = mkdtempSync(join(tmpdir(), "surface-out-of-stack-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

let next = 0;

function dir(): string {
  next += 1;
  return mkdtempSync(join(scratch, `case-${next}-`));
}

const ESC = "\u001b";
const RAN_OUT = ["ran out of", "stack in"].join(" ");
const NESTED = ["is nested too", "deeply: errors in this file may be missing."].join(" ");
const outOfStack = (path: string): string =>
  `error: ${RAN_OUT} ${path}. This is a bug in Bun: errors in this file may be missing.`;
const coloured = (path: string): string =>
  `${ESC}[31merror${ESC}[0m${ESC}[2m:${ESC}[0m ${RAN_OUT} ${path}. This is a bug in Bun: errors in this file may be missing.`;
const nested = (path: string): string => `error: the code in ${path} ${NESTED}`;
const TURBO = "@cire/api:typecheck: ";

interface Command {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly exit: number;
}

const PRINTER = [
  "bash",
  "-c",
  'printf "%s" "$FIXTURE_STDOUT"; printf "%s" "$FIXTURE_STDERR" >&2; exit "$FIXTURE_EXIT"',
];

interface Result {
  readonly exitCode: number;
  readonly output: string;
  readonly summary: string;
  readonly annotations: readonly string[];
}

async function guard(
  args: readonly string[],
  command: Command | null,
  options: { readonly summary?: boolean } = {},
): Promise<Result> {
  const at = dir();
  const summaryFile = join(at, "summary.md");
  const env: Record<string, string | undefined> = {
    ...process.env,
    RUNNER_TEMP: at,
    FIXTURE_STDOUT: command?.stdout ?? "",
    FIXTURE_STDERR: command?.stderr ?? "",
    FIXTURE_EXIT: String(command?.exit ?? 0),
  };
  delete env.GITHUB_STEP_SUMMARY;
  if (options.summary !== false) env.GITHUB_STEP_SUMMARY = summaryFile;
  const proc = Bun.spawn(["bash", SCRIPT, ...args], {
    cwd: at,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  const output = stdout + stderr;
  const summary = existsSync(summaryFile) ? readFileSync(summaryFile, "utf8") : "";
  const annotations = output.split("\n").filter((line) => line.startsWith("::error::"));
  return { exitCode, output, summary, annotations };
}

const typeCheck = (command: Command, options?: { readonly summary?: boolean }) =>
  guard(["Type check", ...PRINTER], command, options);

describe("surface-out-of-stack.sh", () => {
  test("a run that ends with Bun's out-of-stack line on stderr only, behind turbo's prefix and in colour, fails with the line in one plain annotation and in the summary", async () => {
    const { exitCode, summary, annotations } = await typeCheck({
      stdout: `${TURBO}$ bun check --no-script\n`,
      stderr: `${TURBO}${coloured("src/routes/upgrade.ts")}\n${TURBO}Could not finish checking 1 file\n`,
      exit: 1,
    });
    expect(exitCode).toBe(1);
    expect(annotations).toHaveLength(1);
    expect(annotations[0]).toContain(outOfStack("src/routes/upgrade.ts"));
    expect(annotations[0]).not.toContain(ESC);
    expect(summary).toContain(outOfStack("src/routes/upgrade.ts"));
    expect(summary).not.toContain(ESC);
  });

  test("a run that exits 0 but prints the out-of-stack line still fails, with the line in the summary", async () => {
    const { exitCode, summary } = await typeCheck({
      stderr: `${outOfStack("src/routes/rsvp.ts")}\n`,
      exit: 0,
    });
    expect(exitCode).toBe(1);
    expect(summary).toContain(outOfStack("src/routes/rsvp.ts"));
  });

  test("a run that fails on an ordinary type error keeps its own status, and the guard adds no annotation and no summary", async () => {
    const { exitCode, summary, annotations } = await typeCheck({
      stdout: "src/a.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.\n",
      stderr: "Found 1 error in 1 file\n",
      exit: 3,
    });
    expect(exitCode).toBe(3);
    expect(annotations).toEqual([]);
    expect(summary).toBe("");
  });

  test("a clean run passes with no annotation and no summary", async () => {
    const { exitCode, summary, annotations } = await typeCheck({
      stderr: "✓ No type errors in 360 files [220ms]\n",
      exit: 0,
    });
    expect(exitCode).toBe(0);
    expect(annotations).toEqual([]);
    expect(summary).toBe("");
  });

  test("Bun's nested-too-deeply line fails the same way, and the guard does not call it a Bun bug", async () => {
    const { exitCode, summary, annotations } = await typeCheck({
      stderr: `${TURBO}${nested("src/deep.ts")}\n`,
      exit: 1,
    });
    expect(exitCode).toBe(1);
    expect(annotations).toHaveLength(1);
    expect(annotations[0]).toContain(nested("src/deep.ts"));
    expect(annotations[0]).not.toContain("bug");
    expect(summary).toContain(nested("src/deep.ts"));
    expect(summary).not.toContain("bug");
  });

  test("the command's stdout and stderr both reach the step log", async () => {
    const { output } = await typeCheck({
      stdout: "printed on stdout\n",
      stderr: "printed on stderr\n",
      exit: 0,
    });
    expect(output).toContain("printed on stdout");
    expect(output).toContain("printed on stderr");
  });

  test.each([[[]], [["Type check"]], [["", ...PRINTER]]])(
    "with arguments %j it refuses with status 2 and runs nothing",
    async (args) => {
      const { exitCode, output, summary, annotations } = await guard(args, {
        stdout: "the command ran\n",
        exit: 0,
      });
      expect(exitCode).toBe(2);
      expect(output).not.toContain("the command ran");
      expect(annotations).toEqual([]);
      expect(summary).toBe("");
    },
  );

  test("a line holding % stays one annotation line", async () => {
    const { annotations } = await typeCheck({
      stderr: `${outOfStack("src/100%-done.ts")}\n`,
      exit: 1,
    });
    expect(annotations).toHaveLength(1);
    expect(annotations[0]).toContain("src/100%25-done.ts");
  });

  test("with no GITHUB_STEP_SUMMARY it still fails with the command's status and still annotates", async () => {
    const { exitCode, output, annotations } = await typeCheck(
      { stderr: `${outOfStack("src/routes/upgrade.ts")}\n`, exit: 3 },
      { summary: false },
    );
    expect(exitCode).toBe(3);
    expect(output).not.toContain("unbound variable");
    expect(annotations).toHaveLength(1);
    expect(annotations[0]).toContain(outOfStack("src/routes/upgrade.ts"));
  });

  test("the same line printed twice is listed once", async () => {
    const line = outOfStack("src/routes/upgrade.ts");
    const { summary } = await typeCheck({
      stderr: `${TURBO}${line}\n${TURBO}${line}\n`,
      exit: 1,
    });
    expect(summary.split(line)).toHaveLength(2);
  });

  test("source text that only quotes the message, without Bun's error prefix, is not taken for it", async () => {
    const { exitCode, summary, annotations } = await typeCheck({
      stdout: `  12 | const message = "${outOfStack("x.ts")}";\n  13 | const other = "the code in x.ts ${NESTED}";\n`,
      exit: 0,
    });
    expect(exitCode).toBe(0);
    expect(annotations).toEqual([]);
    expect(summary).toBe("");
  });

  test("a type error whose message quotes Bun's line after a space is not taken for it", async () => {
    const { exitCode, summary, annotations } = await typeCheck({
      stdout: `${TURBO}src/a.ts(1,19): error TS2322: Type '"see ${outOfStack("x.ts")}"' is not assignable to type 'number'.\n`,
      stderr: `${TURBO}Found 1 error in 1 file\n`,
      exit: 4,
    });
    expect(exitCode).toBe(4);
    expect(annotations).toEqual([]);
    expect(summary).toBe("");
  });

  test("a line that starts like Bun's but lacks its fixed ending, or is indented, is not taken for it", async () => {
    const { exitCode, summary, annotations } = await typeCheck({
      stderr: `error: ${RAN_OUT} x.ts, chosen text\n  ${outOfStack("y.ts")}\n`,
      exit: 0,
    });
    expect(exitCode).toBe(0);
    expect(annotations).toEqual([]);
    expect(summary).toBe("");
  });

  test("two unfinished files are counted as two", async () => {
    const { exitCode, summary, annotations } = await typeCheck({
      stderr: `${TURBO}${outOfStack("src/a.ts")}\n${TURBO}${outOfStack("src/b.ts")}\n`,
      exit: 1,
    });
    expect(exitCode).toBe(1);
    expect(annotations).toHaveLength(1);
    expect(annotations[0]).toContain(
      "Bun did not finish checking 2 files, so errors in them may be missing.%0A",
    );
    expect(annotations[0]).toContain(outOfStack("src/b.ts"));
    expect(summary).toContain("Bun did not finish checking 2 files");
    expect(summary).not.toContain("The first");
  });

  test("past 40 unfinished files, the annotation and summary show the first 40 and say so", async () => {
    const paths = Array.from({ length: 41 }, (_, i) => `src/f${i + 1}.ts`);
    const { exitCode, summary, annotations } = await typeCheck({
      stderr: paths.map((path) => `${outOfStack(path)}\n`).join(""),
      exit: 1,
    });
    expect(exitCode).toBe(1);
    expect(annotations).toHaveLength(1);
    expect(annotations[0]).toContain(
      "41 files, so errors in them may be missing. The first 40:%0A",
    );
    expect(annotations[0]).toContain(outOfStack("src/f40.ts"));
    expect(annotations[0]).not.toContain(outOfStack("src/f41.ts"));
    expect(summary).toContain("Bun did not finish checking 41 files");
    expect(summary).toContain("The first 40:");
    expect(summary).toContain(outOfStack("src/f40.ts"));
    expect(summary).not.toContain(outOfStack("src/f41.ts"));
  });

  test("a command that does not exist passes its status through", async () => {
    const { exitCode, annotations } = await guard(
      ["Type check", "surface-out-of-stack-no-such-command"],
      null,
    );
    expect(exitCode).toBe(127);
    expect(annotations).toEqual([]);
  });
});
