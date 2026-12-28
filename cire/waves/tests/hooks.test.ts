import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import solid from "@solidjs/vite-plugin";
import { build, type Rollup } from "vite";
import { beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

type Mode = "production" | "development";

async function chunks(mode: Mode): Promise<Rollup.OutputChunk[]> {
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
            cloth: "src/gilded/cloth.ts",
            gilded: "src/gilded/gilded.ts",
            distortion: "src/distortion/DistortionWave.tsx",
          },
          formats: ["es"],
        },
        rollupOptions: { external: [/^solid-js/, /^@solidjs\/web/, /^@shared\//] },
      },
    })) as Rollup.RollupOutput[];
    return out.flatMap((o) => o.output).filter((file) => file.type === "chunk");
  } finally {
    process.env.NODE_ENV = was;
  }
}

const textOf = (all: Rollup.OutputChunk[]) => all.map(({ code }) => code).join("\n");

const loadedWith = (all: Rollup.OutputChunk[], entry: string) => {
  const files = new Set([all.find(({ name }) => name === entry)!.fileName]);
  for (const file of files) {
    for (const next of all.find(({ fileName }) => fileName === file)?.imports ?? [])
      files.add(next);
  }
  return textOf(all.filter(({ fileName }) => files.has(fileName)));
};

let development: Rollup.OutputChunk[];
let production: Rollup.OutputChunk[];

beforeAll(async () => {
  development = await chunks("development");
  production = await chunks("production");
}, 60_000);

describe("a production bundle", () => {
  it("leaves out the test hooks a development bundle carries", () => {
    expect(textOf(development)).toContain("__cireWaves");
    expect(textOf(production)).not.toContain("__cireWaves");
  });

  it("carries upstream's copyright and MIT notice, every line of it", () => {
    const licence = readFileSync(new URL("../vendor/LICENSE", import.meta.url), "utf8");
    const text = textOf(production).replaceAll('\\"', '"');
    const lines = licence.split("\n").filter((line) => line.trim() !== "");
    expect(lines).toContain("Copyright (c) 2026 Jakub Antalik");
    for (const line of lines) expect(text).toContain(line);
  });

  it("gives a caller of the band none of the cloth, which is an entry of its own", () => {
    const [CLOTH_ONLY, BAND_ONLY] = ["halfLen", "barLum"];
    const gilded = loadedWith(production, "gilded");
    expect(gilded).toContain(BAND_ONLY);
    expect(gilded).not.toContain(CLOTH_ONLY);
    expect(loadedWith(production, "cloth")).toContain(CLOTH_ONLY);
  });
});
