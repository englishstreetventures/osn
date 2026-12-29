import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { GOLD_TO_CRIMSON_PRICE, PLANS } from "../../src/lib/plans";
import hosts from "../../src/pages/privacy/hosts.astro?raw";
import terms from "../../src/pages/terms.astro?raw";

const TIERS_SOURCE = readFileSync(
  join(import.meta.dirname, "../../../api/src/services/tiers.ts"),
  "utf8",
);

function readTiers(source: string): string[] {
  const body = source.match(/export const TIERS = \[([^\]]*)\] as const;/)?.[1];
  const ids = [...(body ?? "").matchAll(/"([a-z]+)"/g)].map((m) => m[1]!);
  if (ids.length === 0) throw new Error("tiers.ts no longer declares `export const TIERS = [...]`");
  return ids;
}

function readGuestCaps(source: string): Map<string, number> {
  const body = source.match(/export const TIER_GUEST_CAP = \{([^}]*)\}/)?.[1];
  const caps = new Map(
    [...(body ?? "").matchAll(/(\w+):\s*([\d_]+)/g)].map((m) => [
      m[1]!,
      Number(m[2]!.replaceAll("_", "")),
    ]),
  );
  if (caps.size === 0) {
    throw new Error("tiers.ts no longer declares `export const TIER_GUEST_CAP = {...}`");
  }
  return caps;
}

function readProductAmounts(): Map<string, number> {
  const source = readFileSync(
    join(import.meta.dirname, "../../../billing/src/products.ts"),
    "utf8",
  );
  return new Map(
    source
      .split("defineProduct({")
      .slice(1)
      .map((product) => {
        const id = product.match(/\bid: "(\w+)"/)?.[1];
        const amount = product.match(/currency: "AUD", amount: ([\d_]+)/)?.[1];
        if (!id || !amount)
          throw new Error("products.ts no longer gives each product an AUD amount");
        return [id, Number(amount.replaceAll("_", ""))];
      }),
  );
}

describe("the published plans", () => {
  it("publish the prices the billing Worker charges", () => {
    const paid = PLANS.filter((plan) => plan.price > 0);
    expect(
      new Map([
        ...paid.map((plan): [string, number] => [`wedding_${plan.id}`, plan.price * 100]),
        ["wedding_crimson_from_gold", GOLD_TO_CRIMSON_PRICE * 100],
      ]),
    ).toEqual(readProductAmounts());
  });

  it("advertise each tier's guest cap as cire-api enforces it", () => {
    const caps = readGuestCaps(TIERS_SOURCE);
    expect(PLANS.map((plan) => [plan.id, plan.guestCap])).toEqual(
      PLANS.map((plan) => [plan.id, caps.get(plan.id)]),
    );
  });

  it("list every tier cire-api has, in its order", () => {
    expect(PLANS.map((plan) => plan.id)).toEqual(readTiers(TIERS_SOURCE));
  });

  it("list premium frames among what Crimson adds whenever one exists", () => {
    const catalogue = readFileSync(
      join(import.meta.dirname, "../../../invite-frames/src/index.ts"),
      "utf8",
    );
    const tiers = [...catalogue.matchAll(/tier: "(free|premium)"/g)].map((m) => m[1]);
    if (tiers.length === 0) throw new Error("invite-frames no longer lists `tier:` per frame");
    const crimson = PLANS.find((plan) => plan.id === "crimson");
    const mentionsFrames = crimson?.inclusions.some((line) => /frame/i.test(line)) ?? false;
    expect(mentionsFrames).toBe(tiers.includes("premium"));
  });

  it("list the envelope among what Crimson adds", () => {
    const crimson = PLANS.find((plan) => plan.id === "crimson");
    expect(crimson?.inclusions.some((line) => /envelope/i.test(line))).toBe(true);
    for (const other of PLANS.filter((plan) => plan.id !== "crimson")) {
      expect(other.inclusions.some((line) => /envelope/i.test(line))).toBe(false);
    }
  });

  it("list the vendor directory and enquiries on the free plan, and the couple's own vendors on Crimson", () => {
    expect(
      PLANS.map((plan) => [plan.id, plan.inclusions.filter((line) => /vendor|enquir/i.test(line))]),
    ).toEqual([
      ["ivory", ["Vendor directory, and enquiries to vendors"]],
      ["gold", []],
      ["crimson", ["Your vendors in one place", "Vendor quotes in your budget"]],
    ]);
  });
});

describe("the limit on new enquiries", () => {
  it.each([
    ["the terms", terms],
    ["the hosts' notice", hosts],
  ])("is the one cire-api holds a wedding to, in %s", (_name, page) => {
    const source = readFileSync(
      join(import.meta.dirname, "../../../api/src/services/enquiry-limit.ts"),
      "utf8",
    );
    const limit = source.match(/export const ENQUIRIES_PER_DAY = (\d+);/)?.[1];
    const hours = source.match(/const WINDOW = \{ hours: (\d+) \}/)?.[1];
    if (!limit || !hours)
      throw new Error("enquiry-limit.ts no longer declares the limit as read here");
    expect(page.replace(/\s+/g, " ")).toContain(`up to ${limit} new enquiries in ${hours} hours`);
  });

  it.each([
    ["the terms", terms],
    ["the hosts' notice", hosts],
  ])("is the one cire-api holds a person's own weddings to, in %s", (_name, page) => {
    const source = readFileSync(
      join(import.meta.dirname, "../../../api/src/services/enquiry-limit.ts"),
      "utf8",
    );
    const limit = source.match(/export const SENDER_ENQUIRIES_PER_DAY = (\d+);/)?.[1];
    const hours = source.match(/const WINDOW = \{ hours: (\d+) \}/)?.[1];
    if (!limit || !hours)
      throw new Error("enquiry-limit.ts no longer declares the sender's limit as read here");
    expect(page.replace(/\s+/g, " ")).toContain(
      `up to ${limit} new enquiries in ${hours} hours across`,
    );
  });
});
