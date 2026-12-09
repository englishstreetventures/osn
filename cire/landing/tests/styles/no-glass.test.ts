import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(import.meta.dirname, "../../src/styles/global.css"), "utf8");

describe("the marketing site's stylesheet", () => {
  it("leaves the portals' glass out of its scan", () => {
    expect(CSS).toContain('@source not "../../../ui/src/lib/glass.ts";');
    expect(CSS).toContain('@source not "../../../ui/src/segmented-tabs.tsx";');
  });
});
