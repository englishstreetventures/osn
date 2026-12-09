import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import solid from "@solidjs/vite-plugin";
import { build, type Rollup } from "vite";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

async function bundle(mode: "production" | "development"): Promise<string> {
  const was = process.env.NODE_ENV;
  process.env.NODE_ENV = mode;
  try {
    const out = (await build({
      configFile: false,
      logLevel: "silent",
      mode,
      root,
      plugins: [solid()],
      build: {
        write: false,
        minify: mode === "production",
        lib: {
          entry: {
            gilded: "src/gilded/gilded.ts",
            distortion: "src/distortion/DistortionWave.tsx",
          },
          formats: ["es"],
        },
        rollupOptions: { external: [/^solid-js/, /^@solidjs\/web/, /^@shared\//] },
      },
    })) as Rollup.RollupOutput[];
    return out
      .flatMap((o) => o.output)
      .map((chunk) => (chunk.type === "chunk" ? chunk.code : ""))
      .join("\n");
  } finally {
    process.env.NODE_ENV = was;
  }
}

let built: Promise<{ dev: string; prod: string }> | undefined;

function bundles(): Promise<{ dev: string; prod: string }> {
  built ??= (async () => {
    const dev = await bundle("development");
    const prod = await bundle("production");
    return { dev, prod };
  })();
  return built;
}

describe("a production bundle", () => {
  it("leaves out the test hooks a development bundle carries", async () => {
    const { dev, prod } = await bundles();
    expect(dev).toContain("__cireWaves");
    expect(prod).not.toContain("__cireWaves");
  }, 60_000);

  it("carries upstream's copyright and MIT notice, every line of it", async () => {
    const { prod } = await bundles();
    const licence = readFileSync(new URL("../vendor/LICENSE", import.meta.url), "utf8");
    const text = prod.replaceAll('\\"', '"');
    const lines = licence.split("\n").filter((line) => line.trim() !== "");
    expect(lines).toContain("Copyright (c) 2026 Jakub Antalik");
    for (const line of lines) expect(text).toContain(line);
  }, 60_000);
});
