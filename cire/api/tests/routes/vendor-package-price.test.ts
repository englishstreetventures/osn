import { beforeAll, describe, expect, it } from "bun:test";

import { directoryVendorPackages, directoryVendors } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { asc } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb } from "../../src/db/setup";
import { seeded } from "../laws/bend";
import { appRequest } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const ADMIN = "usr_admin";
const ORG = "org_fern";
const NOW = Temporal.Instant.from("2026-06-20T04:00:00.000Z");
const LIMIT = 9_000_000_000_000;
const PACKAGES_A_LISTING = 6;

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

interface Price {
  amountMinor: number;
  currency: string;
  kind: string;
}
interface Answer {
  error?: string;
  listing?: { packages: { price: Price | null }[] };
}

function setup() {
  const db = createDb(":memory:");
  const app = createApp(db, {
    osnTestKey: auth.key,
    orgMembership: () => Promise.resolve("admin"),
    vendorPortalLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
  });
  db.insert(directoryVendors)
    .values({
      id: "dv_fern",
      name: "Fern",
      listed: "live",
      ownerOrgId: ORG,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  const ask = async (method: "GET" | "PUT", body?: string) => {
    const response = await appRequest(app, `/api/vendor/orgs/${ORG}/listing`, {
      method,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${await auth.sign(ADMIN)}`,
      },
      ...(body === undefined ? null : { body }),
    });
    return { status: response.status, ...((await response.json()) as Answer) };
  };
  const put = (amounts: readonly string[], currency: string) =>
    ask(
      "PUT",
      `{"name":"Fern","categories":["photography"],"packages":[${amounts
        .map(
          (amount) =>
            `{"name":"Day","description":null,"price":{"amountMinor":${amount},"currency":"${currency}","kind":"from"}}`,
        )
        .join()}]}`,
    );
  const rows = () =>
    db
      .select({
        minor: directoryVendorPackages.priceMinor,
        currency: directoryVendorPackages.currency,
      })
      .from(directoryVendorPackages)
      .orderBy(asc(directoryVendorPackages.position))
      .all();
  return { ask, put, rows };
}

const amountsIn = (answer: Answer) =>
  answer.listing?.packages.map(({ price }) => price?.amountMinor);

describe("a package's price sent to cire-api", () => {
  it("is stored and read back as the number sent, at both ends of the range and drawn from a fixed seed", async () => {
    const { ask, put, rows } = setup();
    const { int, pick } = seeded(3209);
    const amounts = [
      0,
      1,
      29,
      1005,
      120_050,
      2 ** 31 - 1,
      2 ** 31,
      2 ** 32,
      2 ** 32 + 1,
      999_999_999_999,
      LIMIT - 1,
      LIMIT,
      ...Array.from({ length: 300 }, () => Math.min(LIMIT, int(10 ** (1 + int(13))) + int(2))),
    ];
    const seen: { sent: number[]; answered: unknown; stored: unknown; read: unknown }[] = [];
    for (let at = 0; at < amounts.length; at += PACKAGES_A_LISTING) {
      const sent = amounts.slice(at, at + PACKAGES_A_LISTING);
      const answered = amountsIn(await put(sent.map(String), pick(["AUD", "JPY", "KWD"])));
      const stored = rows().map(({ minor }) => minor);
      seen.push({ sent, answered, stored, read: amountsIn(await ask("GET")) });
    }
    expect(seen).toEqual(
      seen.map(({ sent }) => ({ sent, answered: sent, stored: sent, read: sent })),
    );
  });

  it.each(["9000000000001", "9000000000000.5", "0.5", "-1", "9007199254740993", "1e300", '"900"'])(
    "is refused and not stored when it is %s",
    async (amount) => {
      const { put, rows } = setup();
      await put(["900"], "AUD");
      expect(await put([amount], "AUD")).toEqual({
        status: 400,
        error: "Missing or invalid fields",
      });
      expect(rows()).toEqual([{ minor: 900, currency: "AUD" }]);
    },
  );
});
