import { describe, expect, it } from "vitest";

import { BillingErasure, BillingService } from "../src/entry";
import type { Env } from "../src/index";

// The entrypoint osn-api binds serves `forget` and nothing else, so the
// identity API can erase a deleted organisation's billing and can read, sell
// or change nothing. A Worker missing its configuration answers it
// `unavailable`, which osn-api keeps queued and sends again.

/** The methods an entrypoint class serves over RPC: its own, not the constructor. */
const methodsOf = (entrypoint: { prototype: object }) =>
  Object.getOwnPropertyNames(entrypoint.prototype)
    .filter((name) => name !== "constructor")
    .toSorted();

describe("BillingErasure", () => {
  it("serves forget alone", () => {
    expect(methodsOf(BillingErasure)).toEqual(["forget"]);
    // The entrypoint products bind serves every call.
    expect(methodsOf(BillingService)).toEqual(
      ["catalogue", "check", "checkout", "forget", "portal", "status"].toSorted(),
    );
  });

  it("answers unavailable on a Worker missing its configuration", async () => {
    const unconfigured: Env = {};
    const erasure = new BillingErasure({} as ExecutionContext, unconfigured);
    expect(await erasure.forget("https://id.musubi.social:org_123")).toEqual({
      ok: false,
      error: "unavailable",
    });
  });
});
