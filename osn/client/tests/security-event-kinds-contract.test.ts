import { describe, expect, it } from "vitest";

import { SECURITY_EVENT_KIND_VALUES as SERVER_KINDS } from "../../../shared/observability/src/metrics/attrs";
import { SECURITY_EVENT_KIND_VALUES as CLIENT_KINDS } from "../src/security-events";

describe("security-event kinds", () => {
  it("lists every kind osn-api declares, and none it does not", () => {
    expect(new Set(CLIENT_KINDS)).toEqual(new Set(SERVER_KINDS));
  });

  it("lists each kind once", () => {
    expect(new Set(CLIENT_KINDS).size).toBe(CLIENT_KINDS.length);
  });
});
