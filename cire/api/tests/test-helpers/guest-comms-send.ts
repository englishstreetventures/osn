import { BOOTSTRAP_WEDDING_ID } from "@cire/db";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import type { TestDb } from "../../src/db/setup";
import { guestLinkKeysFor } from "../../src/lib/guest-comms-links";
import { guestCommsService } from "../../src/services/guest-comms";
import { fakeKeyedEmail } from "./fake-keyed-email";

const KIND_MAIL = "https://kind.example.test";

const request = (familyId: string) => ({
  weddingId: BOOTSTRAP_WEDDING_ID,
  kind: "save_the_date" as const,
  households: [familyId],
  hostOsnProfileId: "usr_dev_bootstrap_owner",
  compose: () => ({
    template: "guest-address-confirmation" as const,
    data: { confirmUrl: KIND_MAIL },
  }),
});

const OPTIONS = {
  links: {
    apiOrigin: "http://localhost",
    keys: guestLinkKeysFor("guest-link-secret-for-tests-0123456789")!,
    privacyNoticeUrl: "https://invite.example.test/privacy",
  },
  restoreStop: { bucket: undefined, deployed: false },
};

/**
 * A save-the-date to one household of the bootstrap wedding, through a
 * transport that accepts everything: each email that went, `asks` when it was a
 * request to confirm the address, and what the hosts are told.
 */
export async function sendSaveTheDate(db: TestDb, familyId: string) {
  const { calls, layer } = fakeKeyedEmail();
  const result = await Effect.runPromise(
    guestCommsService
      .send(request(familyId), OPTIONS)
      .pipe(Effect.provideService(DbService, db), Effect.provide(layer)),
  );
  const mailed = calls.flatMap((c) =>
    c.inputs.map((i) => ({
      to: i.to,
      asks: (i.data as { confirmUrl: string }).confirmUrl !== KIND_MAIL,
    })),
  );
  return { mailed, result };
}

/** What the hosts are shown before {@link sendSaveTheDate}. */
export function previewSaveTheDate(db: TestDb, familyId: string) {
  return Effect.runPromise(
    guestCommsService
      .preview(request(familyId), OPTIONS)
      .pipe(Effect.provideService(DbService, db), Effect.provide(fakeKeyedEmail().layer)),
  );
}
