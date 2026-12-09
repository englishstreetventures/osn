import { describe, it, expect } from "vitest";

import { classifyHttpStatus, EMAIL_METRICS } from "../src/metrics";

describe("classifyHttpStatus", () => {
  const cases: Array<{ status: number; expected: ReturnType<typeof classifyHttpStatus> }> = [
    { status: 200, expected: "2xx" },
    { status: 299, expected: "2xx" },
    { status: 199, expected: "network" },
    { status: 300, expected: "network" },
    { status: 399, expected: "network" },
    { status: 400, expected: "4xx" },
    { status: 499, expected: "4xx" },
    { status: 500, expected: "5xx" },
    { status: 599, expected: "5xx" },
    { status: 600, expected: "network" },
  ];
  for (const { status, expected } of cases) {
    it(`${String(status)} → ${expected}`, () => {
      expect(classifyHttpStatus(status)).toBe(expected);
    });
  }
});

describe("EMAIL_METRICS canonical names", () => {
  it("are the documented `osn.email.*` names", () => {
    expect(EMAIL_METRICS).toEqual({
      sendAttempts: "osn.email.send.attempts",
      sendDuration: "osn.email.send.duration",
      renderDuration: "osn.email.render.duration",
      dispatchStatus: "osn.email.dispatch.http_status",
    });
  });
});
