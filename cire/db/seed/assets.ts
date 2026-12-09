import { deflateSync } from "node:zlib";

import { $ } from "bun";

import { customisation, events } from "./data";

const DEV_BUCKET = "cire-assets-dev";

type Placeholder = {
  readonly key: string;
  readonly width: number;
  readonly height: number;
  readonly hue: number;
};

export function placeholders(): readonly Placeholder[] {
  const eventSlots = Object.values(events).map((event, index) => ({
    key: event.eventImageKey,
    width: 1200,
    height: 800,
    hue: 20 + index * 47,
  }));

  return [
    { key: customisation.heroImageKey, width: 1920, height: 1080, hue: 210 },
    { key: customisation.storyImageKey, width: 1400, height: 1050, hue: 330 },
    { key: customisation.footerImageKey, width: 1400, height: 1050, hue: 150 },
    ...eventSlots,
  ];
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xff_ff_ff_ff;
  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function encodePng(
  width: number,
  height: number,
  pixel: (x: number, y: number) => readonly [number, number, number],
): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 3));
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    raw[offset] = 0;
    offset += 1;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y);
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      offset += 3;
    }
  }

  const ihdr = new Uint8Array(13);
  const header = new DataView(ihdr.buffer);
  header.setUint32(0, width);
  header.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 2;

  return concat([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", new Uint8Array(deflateSync(raw, { level: 9 }))),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

function hsl(
  hue: number,
  saturation: number,
  lightness: number,
): readonly [number, number, number] {
  const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const hp = (((hue % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r, g, b] =
    hp < 1
      ? [c, x, 0]
      : hp < 2
        ? [x, c, 0]
        : hp < 3
          ? [0, c, x]
          : hp < 4
            ? [0, x, c]
            : hp < 5
              ? [x, 0, c]
              : [c, 0, x];
  const m = lightness - c / 2;
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)] as const;
}

export function render(spec: Placeholder): Uint8Array {
  const { width, height, hue } = spec;
  return encodePng(width, height, (x, y) => {
    const u = x / width;
    const v = y / height;
    const wash = 0.34 + 0.3 * (1 - v) + 0.08 * Math.sin((u + v) * Math.PI * 1.5);
    const band = 0.04 * Math.sin(v * Math.PI * 6);
    return hsl(hue + 24 * u, 0.16, Math.min(0.92, Math.max(0.16, wash + band)));
  });
}

async function upload(spec: Placeholder, dir: string): Promise<void> {
  const file = `${dir}/${spec.key.replaceAll("/", "_")}.png`;
  await Bun.write(file, render(spec));

  const api = new URL("../../api", import.meta.url).pathname;
  const { exitCode } =
    await $`bunx wrangler r2 object put ${`${DEV_BUCKET}/${spec.key}`} --file=${file} --content-type=image/png --remote`
      .cwd(api)
      .nothrow();

  if (exitCode !== 0) {
    throw new Error(`wrangler r2 object put failed for ${spec.key} (exit ${exitCode})`);
  }
}

if (import.meta.main) {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(`${tmpdir()}/cire-assets-`);

  const specs = placeholders();
  console.log(`Uploading ${specs.length} placeholder images to ${DEV_BUCKET}…`);
  for (const spec of specs) {
    await upload(spec, dir);
    console.log(`  ✓ ${spec.key} (${spec.width}×${spec.height})`);
  }
  console.log("Done. R2 objects outlive the D1 reset — re-run only after recreating the bucket.");
}
