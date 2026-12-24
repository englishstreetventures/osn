import { expect, it } from "bun:test";

import { directoryVendors, vendorEnquiries, vendors } from "@cire/db";
import type { SendEmailInput } from "@shared/email";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { createBillingClient } from "../../src/services/billing";
import { claimReviewService } from "../../src/services/claim-review";
import { fakeBillingBinding, vendorProAnswer } from "../test-helpers/billing-binding";
import { instantOf } from "../test-helpers/instant";
import { insertWedding } from "../test-helpers/wedding";

const HOUR_AGO = new Date(Date.now() - 3_600_000);

async function sweepOne(row: Partial<typeof vendorEnquiries.$inferInsert>) {
  const db = createDb(":memory:");
  seedDb(db);
  insertWedding(db, { id: "wed_1", slug: "one", displayName: "Sam and Alex", owners: ["usr_c"] });
  db.insert(directoryVendors)
    .values({
      id: "dv_1",
      ownerOrgId: "org_1",
      claimedByProfileId: "usr_v",
      name: "Bloom Co",
      email: "bloom@vendor.test",
      listed: "live",
      createdAt: instantOf(HOUR_AGO),
      updatedAt: instantOf(HOUR_AGO),
    })
    .run();
  db.insert(vendors)
    .values({
      id: "ven_1",
      weddingId: "wed_1",
      directoryVendorId: "dv_1",
      name: "Bloom Co",
      category: "florist",
      status: "researching",
      sortOrder: 0,
      createdAt: instantOf(HOUR_AGO),
      updatedAt: instantOf(HOUR_AGO),
    })
    .run();
  db.insert(vendorEnquiries)
    .values({
      id: "enq_1",
      weddingId: "wed_1",
      directoryVendorId: "dv_1",
      vendorId: "ven_1",
      pendingBody: "Are you free?",
      status: "open",
      createdBy: "usr_c",
      lastMessageAt: instantOf(HOUR_AGO),
      createdAt: instantOf(HOUR_AGO),
      updatedAt: instantOf(HOUR_AGO),
      ...row,
    })
    .run();
  const sent: SendEmailInput[] = [];
  const billing = fakeBillingBinding(vendorProAnswer(false));
  await Effect.runPromise(
    claimReviewService
      .sweep(null, {
        gate: {
          billing: createBillingClient(billing.binding, "https://id.musubi.test"),
          enforced: true,
        },
        emailOnly: {
          lookup: async (ids) => ({
            answered: true,
            emails: new Map(ids.map((id) => [id, "sam@couple.test"])),
          }),
          sendEmail: (msg) => Effect.sync(() => (sent.push(msg), "taken")),
        },
      })
      .pipe(Effect.provideService(DbService, db)),
  );
  expect(sent).toHaveLength(1);
  return sent[0]!.data;
}

const OWED = {
  routing: "email",
  emailDueAt: instantOf(HOUR_AGO),
  emailCarriesAddress: true,
  emailAttempts: 1,
} as const;

it.each([
  ["a buffered enquiry sent as an email", {}],
  ["an owed email tried again", OWED],
])("%s carries the details stored with it", async (_label, over) => {
  expect(
    await sweepOne({
      ...over,
      sharedEvents: '[{"date":"2027-03-06","name":"Garden Ceremony"},{"date":"2027-03-07"}]',
      sharedGuestCount: 120,
    }),
  ).toMatchObject({
    message: "Are you free?",
    details: [
      { label: "Events", values: ["Garden Ceremony on Sat, 6 Mar 2027", "Sun, 7 Mar 2027"] },
      { label: "Guests", values: ["About 120"] },
    ],
  });
});

it.each([
  ["a buffered enquiry", {}],
  ["an owed email", OWED],
])("%s stored before details existed has no details key", async (_label, over) => {
  expect(Object.hasOwn(await sweepOne(over), "details")).toBe(false);
});
