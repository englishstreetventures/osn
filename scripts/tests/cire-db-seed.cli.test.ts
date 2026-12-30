import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "..", "cire-db-seed.sh");

const SEED_CALL = [
  "--config",
  "../api/wrangler.toml",
  "d1",
  "execute",
  "cire-db",
  "--local",
  "--file=./seed/dev-seed.sql",
];

let root: string;

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "cire-db-seed-cli-")));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const binDir = (dir: string) => join(dir, "cire", "api", "node_modules", ".bin");

function tree(): string {
  const dir = mkdtempSync(join(root, "tree-"));
  mkdirSync(join(dir, "scripts"));
  copyFileSync(SCRIPT, join(dir, "scripts", "cire-db-seed.sh"));
  mkdirSync(join(dir, "cire", "db"), { recursive: true });
  mkdirSync(binDir(dir), { recursive: true });
  const stub = join(binDir(dir), "wrangler");
  writeFileSync(
    stub,
    `#!/usr/bin/env bash
printf '%s' "$CIRE_DEV_OWNER_PROFILE_ID" > ${JSON.stringify(join(dir, "receivedProfileId"))}
printf '%s\\0' "$#" "$@" >> ${JSON.stringify(join(dir, "calls.log"))}
`,
  );
  chmodSync(stub, 0o755);
  return dir;
}

function calls(dir: string): string[][] {
  const log = join(dir, "calls.log");
  if (!existsSync(log)) return [];
  const fields = readFileSync(log, "utf8").split("\0").slice(0, -1);
  const made: string[][] = [];
  for (let at = 0; at < fields.length; at += Number(fields[at]) + 1) {
    made.push(fields.slice(at + 1, at + 1 + Number(fields[at])));
  }
  return made;
}

async function seed(profileId: string) {
  const dir = tree();
  const proc = Bun.spawn(["bash", join(dir, "scripts", "cire-db-seed.sh")], {
    env: { PATH: `${binDir(dir)}:${process.env.PATH}`, CIRE_DEV_OWNER_PROFILE_ID: profileId },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  const received = join(dir, "receivedProfileId");
  return {
    exitCode,
    stderr,
    receivedProfileId: existsSync(received) ? readFileSync(received, "utf8") : undefined,
    calls: calls(dir),
  };
}

describe.concurrent("CIRE_DEV_OWNER_PROFILE_ID", () => {
  test.each([
    ["a profile id followed by a second line", "usr_abc\n'; SELECT 1; --"],
    ["a profile id followed by more text on its line", "usr_abc'; SELECT 1; --"],
    ["the prefix alone", "usr_"],
    ["a profile id with a trailing newline", "usr_abc\n"],
    ["text before a profile id", "'; SELECT 1; --usr_abc"],
    ["a profile id followed by an apostrophe", "usr_abc'"],
  ])("%s is refused after the seed file, with no owner statement", async (_, value) => {
    const run = await seed(value);
    expect(run.stderr).toContain("Refusing.");
    expect(run.exitCode).toBe(1);
    expect(run.calls).toEqual([SEED_CALL]);
    expect(run.receivedProfileId).toBe(value);
  });

  test("a profile id is written to the owner seat in a second call", async () => {
    const run = await seed("usr_Ab3-x_9");
    expect({ stderr: run.stderr, exitCode: run.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(run.calls).toEqual([
      SEED_CALL,
      [
        ...SEED_CALL.slice(0, -1),
        "--command",
        expect.stringContaining("SET osn_profile_id='usr_Ab3-x_9'"),
      ],
    ]);
  });
});
