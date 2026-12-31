import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));

const DRAW_THEIR_OWN_FAILURE = ["components/SettingsPanel.tsx", "components/setup/setup-host.tsx"];

it("loads every part of the portal through lazyPart or lazyDialog, so a failed load always says so", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((file) =>
    /\.tsx?$/.test(file),
  );
  const bare = files.filter((file) => /= lazy\(/.test(readFileSync(join(SRC, file), "utf8")));
  expect(files.length).toBeGreaterThan(100);
  expect(bare.toSorted()).toEqual(DRAW_THEIR_OWN_FAILURE);
});
