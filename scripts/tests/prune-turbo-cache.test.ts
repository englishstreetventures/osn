import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { activeHashesFromRuns, pruneTurboCache } from "../prune-turbo-cache";

const dirs: string[] = [];

function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), "prune-turbo-cache-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) {
    rmSync(dirs.pop()!, { recursive: true, force: true });
  }
});

describe("prune-turbo-cache", () => {
  test("keeps active hashes across multiple run summaries, removes stale artifacts, and clears runsDir", () => {
    const root = makeTemp();
    const cacheDir = join(root, "cache");
    const runsDir = join(root, "runs");
    mkdirSync(cacheDir, { recursive: true });
    mkdirSync(runsDir, { recursive: true });

    const keepA = "0123456789abcdef";
    const keepB = "fedcba9876543210";
    const stale = "aaaaaaaaaaaaaaaa";

    writeFileSync(join(runsDir, "run-1.json"), JSON.stringify({ tasks: [{ hash: keepA }] }));
    writeFileSync(join(runsDir, "run-2.json"), JSON.stringify({ tasks: [{ hash: keepB }] }));

    for (const hash of [keepA, keepB, stale]) {
      writeFileSync(join(cacheDir, `${hash}.tar.zst`), "x".repeat(100));
      writeFileSync(join(cacheDir, `${hash}-meta.json`), "{}");
      writeFileSync(join(cacheDir, `${hash}-manifest.json`), "{}");
    }
    writeFileSync(join(cacheDir, "unrelated.txt"), "keep");

    const result = pruneTurboCache(cacheDir, runsDir);
    expect(result).toEqual({
      keptFiles: 6,
      removedFiles: 3,
      freedBytes: 104,
      skipped: false,
    });
    expect(readdirSync(cacheDir).toSorted()).toEqual(
      [
        `${keepA}-manifest.json`,
        `${keepA}-meta.json`,
        `${keepA}.tar.zst`,
        `${keepB}-manifest.json`,
        `${keepB}-meta.json`,
        `${keepB}.tar.zst`,
        "unrelated.txt",
      ].toSorted(),
    );
    expect(existsSync(runsDir)).toBe(false);
  });

  test("fails safe when runsDir is missing or has no valid hashes", () => {
    const root = makeTemp();
    const cacheDir = join(root, "cache");
    const runsDir = join(root, "runs");
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(cacheDir, "aaaaaaaaaaaaaaaa.tar.zst"), "data");

    expect(pruneTurboCache(cacheDir, runsDir)).toEqual({
      keptFiles: 0,
      removedFiles: 0,
      freedBytes: 0,
      skipped: true,
    });
    expect(readdirSync(cacheDir)).toEqual(["aaaaaaaaaaaaaaaa.tar.zst"]);
  });

  test("ignores malformed run JSON files without throwing", () => {
    const root = makeTemp();
    const runsDir = join(root, "runs");
    mkdirSync(runsDir, { recursive: true });
    writeFileSync(join(runsDir, "broken.json"), "{not-json");
    writeFileSync(
      join(runsDir, "good.json"),
      JSON.stringify({ tasks: [{ hash: "0123456789ABCDEF" }] }),
    );

    expect([...activeHashesFromRuns(runsDir)]).toEqual(["0123456789abcdef"]);
  });
});
