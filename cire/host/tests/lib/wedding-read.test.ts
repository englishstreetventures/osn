import { describe, expect, it } from "vitest";

import { lostAccess, needsSignIn, ReadFailed } from "../../src/lib/wedding-read";

describe("a wedding read's failure", () => {
  it("carries the status it was answered with", () => {
    const failed = new ReadFailed("/rsvps", 403);
    expect([failed.status, failed.message, failed.name]).toEqual([403, "/rsvps 403", "ReadFailed"]);
  });

  it("asks for a sign-in on a 401 and on nothing else", () => {
    expect(needsSignIn(new ReadFailed("/tasks", 401))).toBe(true);
    for (const status of [403, 404, 429, 500]) {
      expect(needsSignIn(new ReadFailed("/tasks", status))).toBe(false);
    }
    expect(needsSignIn(new Error("401"))).toBe(false);
  });

  it("calls 401, 403 and 404 lost access, and a server or limit failure not", () => {
    for (const status of [401, 403, 404]) {
      expect(lostAccess(new ReadFailed("/rsvps", status))).toBe(true);
    }
    for (const status of [429, 500, 503]) {
      expect(lostAccess(new ReadFailed("/rsvps", status))).toBe(false);
    }
    expect(lostAccess(new Error("403"))).toBe(false);
  });
});
