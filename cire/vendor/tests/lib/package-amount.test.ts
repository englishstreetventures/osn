import { expect, it } from "vitest";

import { readAmount } from "../../src/lib/package-amount";

it.each([
  [".5", 50],
  [".50", 50],
  ["1200.", 120_000],
])("reads %s in dollars as %s cents", (typed, minor) => {
  expect(readAmount(typed, "AUD")).toEqual({ minor });
});
