import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import { githubExpectations } from "../src/secrets/compare";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));

const DEV_LISTING = [
  "api",
  "--paginate",
  "repos/{owner}/{repo}/environments/dev/secrets",
  "--jq",
  ".secrets[].name",
].join(" ");

interface Run {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly fakeRan: boolean;
}

function checkDev(names: readonly string[]): Run {
  const dir = mkdtempSync(join(tmpdir(), "check-github-secrets-"));
  try {
    const list = join(dir, "names");
    const marker = join(dir, "fake-ran");
    writeFileSync(list, names.map((name) => `${name}\n`).join(""));
    writeFileSync(
      join(dir, "gh"),
      [
        "#!/bin/sh",
        `: > '${marker}'`,
        `if [ "$*" = '${DEV_LISTING}' ]; then cat '${list}'; exit 0; fi`,
        'echo "unexpected gh call: $*" >&2',
        "exit 3",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    const result = Bun.spawnSync(["bun", "run", "secrets:check-github", "--", "--tier", "dev"], {
      cwd: PACKAGE,
      env: {
        PATH: `${dir}:${process.env.PATH ?? ""}`,
        HOME: dir,
        GH_CONFIG_DIR: dir,
        GH_TOKEN: "not-a-token",
        GH_REPO: "invalid/invalid",
      },
    });
    return {
      exitCode: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
      fakeRan: existsSync(marker),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("secrets:check-github -- --tier dev", () => {
  test("R0: exits 0 when the dev Environment holds exactly what it must", () => {
    const run = checkDev(githubExpectations("dev"));
    expect(run.fakeRan).toBe(true);
    expect(run.stderr).not.toContain("unexpected gh call");
    expect(run.stdout).toBe("ok    GitHub Environment dev\n");
    expect(run.exitCode).toBe(0);
  });

  test.each(["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN_DEV"])(
    "R1: exits 1 when the dev Environment holds %s again, naming it",
    (name) => {
      const run = checkDev([...githubExpectations("dev"), name]);
      expect(run.fakeRan).toBe(true);
      expect(run.stdout).toBe(`DIFF  GitHub Environment dev — forbidden but set: ${name}\n`);
      expect(run.exitCode).toBe(1);
    },
  );
});
