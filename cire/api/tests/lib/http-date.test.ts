import { describe, expect, it } from "bun:test";

import { Temporal } from "@shared/temporal";

import { httpDate } from "../../src/lib/http-date";

describe("httpDate", () => {
  it.each([
    ["2026-01-04T00:00:00Z", "Sun, 04 Jan 2026 00:00:00 GMT"],
    ["2026-02-02T01:02:03Z", "Mon, 02 Feb 2026 01:02:03 GMT"],
    ["2026-03-03T23:59:59.999Z", "Tue, 03 Mar 2026 23:59:59 GMT"],
    ["2026-04-01T12:00:00Z", "Wed, 01 Apr 2026 12:00:00 GMT"],
    ["2026-05-07T12:00:00Z", "Thu, 07 May 2026 12:00:00 GMT"],
    ["2026-06-05T12:00:00Z", "Fri, 05 Jun 2026 12:00:00 GMT"],
    ["2026-07-04T12:00:00Z", "Sat, 04 Jul 2026 12:00:00 GMT"],
    ["2026-08-31T12:00:00Z", "Mon, 31 Aug 2026 12:00:00 GMT"],
    ["2026-09-30T23:30:00-02:00", "Thu, 01 Oct 2026 01:30:00 GMT"],
    ["2026-09-15T12:00:00Z", "Tue, 15 Sep 2026 12:00:00 GMT"],
    ["2026-11-15T12:00:00Z", "Sun, 15 Nov 2026 12:00:00 GMT"],
    ["2026-12-24T15:34:02Z", "Thu, 24 Dec 2026 15:34:02 GMT"],
  ])("writes %s as an HTTP date", (at, text) => {
    expect(httpDate(Temporal.Instant.from(at))).toBe(text);
  });
});
