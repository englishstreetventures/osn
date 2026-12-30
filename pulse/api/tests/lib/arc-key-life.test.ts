import { expect, it } from "vitest";

import { keyLifeMs } from "../../src/lib/arc-key-life";

it("gives whole milliseconds for a setting in part hours, so the key's end is a moment", () => {
  expect(keyLifeMs("2.3333333", 24)).toBe(8_399_999);
});
