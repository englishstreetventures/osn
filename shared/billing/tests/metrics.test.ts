import { describe, expect, it } from "vitest";

import { bucketEventType, bucketPurchaseStatus, bucketStatus } from "../src/metrics";

describe("metric attribute buckets", () => {
  it("collapses an event type outside the handled set to other", () => {
    expect(bucketEventType("invoice.paid")).toBe("invoice.paid");
    expect(bucketEventType("evt_1A2B3C.attacker")).toBe("other");
    expect(bucketEventType("customer.created")).toBe("other");
  });

  it("keeps the refund events purchases handle as themselves", () => {
    expect(bucketEventType("refund.failed")).toBe("refund.failed");
    expect(bucketEventType("charge.refunded")).toBe("charge.refunded");
  });

  it("collapses an unknown subscription status to other, and absence to none", () => {
    expect(bucketStatus("past_due")).toBe("past_due");
    expect(bucketStatus("sub_1234")).toBe("other");
    expect(bucketStatus(null)).toBe("none");
  });

  it("collapses an unknown purchase status to other, and absence to none", () => {
    expect(bucketPurchaseStatus("refunded_by_person")).toBe("refunded_by_person");
    expect(bucketPurchaseStatus("bpur_1234")).toBe("other");
    expect(bucketPurchaseStatus(null)).toBe("none");
  });
});
