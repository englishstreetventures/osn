import { describe, expect, it } from "bun:test";

import {
  bucketCspDisposition,
  bucketParseReason,
  CIRE_METRICS,
  metricCspReport,
  type CspReportAttrs,
} from "../src/metrics";
import { counterValue } from "./test-helpers/metrics-harness";

describe("bucketParseReason", () => {
  it("maps each known spreadsheet error _tag to its bucket", () => {
    expect(bucketParseReason("FormulaInjectionDetected")).toBe("formula_injection");
    expect(bucketParseReason("MissingRequiredColumn")).toBe("missing_column");
    expect(bucketParseReason("UnmatchedEventColumn")).toBe("unmatched_event_column");
    expect(bucketParseReason("MalformedSpreadsheet")).toBe("malformed");
  });

  it("collapses unknown / empty tags to the bounded 'other' bucket", () => {
    expect(bucketParseReason("SomeFutureError")).toBe("other");
    expect(bucketParseReason("")).toBe("other");
  });
});

describe("bucketCspDisposition", () => {
  it("tolerates case and surrounding whitespace", () => {
    expect(bucketCspDisposition(" Enforce ")).toBe("enforce");
    expect(bucketCspDisposition("REPORT")).toBe("report");
  });
});

describe("metricCspReport", () => {
  it("records only the three declared attributes, whatever else the object carries", async () => {
    const attrs: CspReportAttrs = {
      effectiveDirective: "child-src",
      site: "vendor",
      disposition: "report",
    };
    const wider = { ...attrs, documentPath: "/listing", blockedUri: "https://x.example" };
    const before = await counterValue(CIRE_METRICS.cspReport, attrs);
    metricCspReport(wider);
    expect(await counterValue(CIRE_METRICS.cspReport, attrs)).toBe(before + 1);
  });
});
