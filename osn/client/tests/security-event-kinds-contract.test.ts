/**
 * The security-event kinds the client knows against the kinds osn-api
 * declares (`SECURITY_EVENT_KIND_VALUES` in
 * `shared/observability/src/metrics/attrs.ts`, the union every service that
 * records an event and the counter it bumps are typed by). The banner gives
 * each kind the client lists a headline of its own, so a kind the server adds
 * alone would reach a reader as the general line, and one the client keeps
 * after the server drops it is a headline nothing can show. Either fails here.
 *
 * Reads a file outside the package, so it runs as the `repo` project
 * (`test:repo`), which turbo reruns when that file changes.
 */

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
