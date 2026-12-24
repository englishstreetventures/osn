import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import source from "../src/person-avatar.tsx?raw";

const avatar = readFileSync(
  new URL("../../../shared/ui/src/ui/avatar.tsx", import.meta.url),
  "utf8",
);

describe("person-avatar.tsx", () => {
  it("loads no menu library", () => {
    expect(source).not.toMatch(/@ui-sdk\/solid\/menu|ui\/dropdown-menu/);
    expect(source.match(/from "([^"]+)"/g)).toEqual([
      'from "@shared/ui/ui/avatar"',
      'from "solid-js"',
    ]);
    expect(avatar).not.toMatch(/@ui-sdk\/solid\/menu|ui\/dropdown-menu/);
  });
});
