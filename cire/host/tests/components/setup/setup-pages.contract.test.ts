import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ONBOARDING_STEPS } from "../../../src/components/setup/setup-pages";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

describe("the portal's setup steps match the column's", () => {
  it("lists the values weddings.onboarding_step can hold, in the order the API ranks them", () => {
    const schema = read("../../../../db/src/schema.ts");
    const declared = schema.match(/text\("onboarding_step", \{\s*enum: \[([^\]]+)\]/)?.[1];
    expect(declared, "could not read the steps from cire/db/src/schema.ts").toBeTruthy();
    const steps = [...(declared ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    expect([...ONBOARDING_STEPS]).toEqual(steps);
  });
});
