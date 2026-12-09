import { describe, expect, it } from "bun:test";

import { decideCapability, policyFor } from "../../src/middleware/wedding-role";
import type { WeddingCapability, WeddingRole } from "../../src/middleware/wedding-role";

const EXPECTED: Record<WeddingRole, Record<WeddingCapability, boolean>> = {
  owner: { member: true, editor: true, runSheet: true, manage: true },
  editor: { member: true, editor: true, runSheet: true, manage: false },
  viewer: { member: true, editor: false, runSheet: true, manage: false },
  helper: { member: false, editor: false, runSheet: true, manage: false },
};

const ROLES = Object.keys(EXPECTED) as WeddingRole[];
const CAPABILITIES = Object.keys(EXPECTED.owner) as WeddingCapability[];

describe("policyFor", () => {
  for (const role of ROLES) {
    for (const capability of CAPABILITIES) {
      const expected = EXPECTED[role][capability];
      it(`${expected ? "grants" : "refuses"} ${capability} to ${role}`, () => {
        expect(decideCapability(role, capability).allowed).toBe(expected);
      });
    }
  }

  it("grants the owner every capability there is", () => {
    expect([...policyFor("owner").capabilities].toSorted()).toEqual([...CAPABILITIES].toSorted());
  });
});

describe("refusal strings", () => {
  it("gives a viewer read_only_role, the string the portal turns into an upgrade prompt", () => {
    const decision = decideCapability("viewer", "editor");
    expect(decision).toEqual({ allowed: false, error: "read_only_role" });
  });

  it("reserves read_only_role for the viewer alone", () => {
    const leaky = ROLES.filter((role) => role !== "viewer").filter((role) =>
      CAPABILITIES.some((capability) => {
        const decision = decideCapability(role, capability);
        return !decision.allowed && decision.error === "read_only_role";
      }),
    );
    expect(leaky).toEqual([]);
  });

  it("never carries an error on an allowed decision", () => {
    for (const role of ROLES) {
      for (const capability of CAPABILITIES) {
        const decision = decideCapability(role, capability);
        if (decision.allowed) expect(decision).toEqual({ allowed: true });
      }
    }
  });
});

describe("policy shape", () => {
  it("names a refusal string for every role, including the fully-privileged ones", () => {
    for (const role of ROLES) {
      expect(["forbidden", "read_only_role"]).toContain(policyFor(role).refusal);
    }
  });
});
