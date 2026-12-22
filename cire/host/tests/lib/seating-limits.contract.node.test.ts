import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  BULK_MOST,
  FEATURE_DEFAULTS,
  MAX_POSITION_CM,
  MAX_ROOM_CM,
  MAX_TABLE_CAPACITY,
  MAX_TABLES_PER_PLAN,
  MIN_FEATURE_CM,
  MIN_ROOM_CM,
  ROOM_RATIOS,
} from "../../src/lib/seating-arrange";
import { MAX_SEATS_PER_BATCH } from "../../src/lib/seating-seats";

const FILE = "cire/api/src/schemas/seating.ts";
let source: string | undefined;
const api = () =>
  (source ??= readFileSync(
    fileURLToPath(new URL("../../../api/src/schemas/seating.ts", import.meta.url)),
    "utf8",
  ));

function numberIn(name: string): number {
  const found = new RegExp(`export const ${name} = ([\\d_]+);`).exec(api())?.[1];
  expect(found, `could not read ${name} from ${FILE}`).toBeTruthy();
  return Number((found ?? "").replaceAll("_", ""));
}

function listIn(pattern: RegExp, what: string): string[] {
  const found = pattern.exec(api())?.[1];
  expect(found, `could not read ${what} from ${FILE}`).toBeTruthy();
  return [...(found ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
}

describe("the portal's arranging limits match the API's", () => {
  it.each([
    ["MAX_TABLE_CAPACITY", MAX_TABLE_CAPACITY],
    ["MAX_TABLES_PER_PLAN", MAX_TABLES_PER_PLAN],
    ["MAX_TABLES_PER_BULK", BULK_MOST],
    ["MAX_POSITION_CM", MAX_POSITION_CM],
    ["MIN_ROOM_CM", MIN_ROOM_CM],
    ["MAX_ROOM_CM", MAX_ROOM_CM],
    ["MIN_FEATURE_CM", MIN_FEATURE_CM],
    ["MAX_SEATS_PER_BATCH", MAX_SEATS_PER_BATCH],
  ])("holds %s where the API does", (name, host) => {
    expect(host).toBe(numberIn(name));
  });

  it("offers the room shapes the API takes, in its order", () => {
    expect([...ROOM_RATIOS]).toEqual(
      listIn(/export const ROOM_RATIOS = \[([^\]]+)\] as const;/, "ROOM_RATIOS"),
    );
  });

  it("adds the feature kinds the API takes", () => {
    expect(Object.keys(FEATURE_DEFAULTS).toSorted()).toEqual(
      listIn(/kind: Schema\.Literals\(\[("dance"[^\]]+)\]\)/, "the feature kinds").toSorted(),
    );
  });
});
