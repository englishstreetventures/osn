import { describe, expect, it } from "vitest";

import { PULSE_METRICS } from "../src/metrics";

describe("PULSE_METRICS naming", () => {
  it("all names follow the pulse.* lowercase dotted convention", () => {
    const nameRe = /^pulse\.[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
    for (const name of Object.values(PULSE_METRICS)) {
      expect(name, `${name} does not match ${nameRe}`).toMatch(nameRe);
    }
  });

  it("every metric name is unique", () => {
    const values = Object.values(PULSE_METRICS);
    expect(new Set(values).size).toBe(values.length);
  });
});
