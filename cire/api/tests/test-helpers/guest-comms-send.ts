import { BOOTSTRAP_WEDDING_ID } from "@cire/db";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import type { TestDb } from "../../src/db/setup";
import { guestLinkKeysFor } from "../../src/lib/guest-comms-links";
import { guestCommsService } from "../../src/services/guest-comms";
import { fakeKeyedEmail } from "./fake-keyed-email";

const KIND_MAIL = "https://kind.example.test";

/**
 * A save-the-date to one household of the bootstrap wedding, through a
 * transport that accepts everything: each email that went, `asks` when it was a
 * request to confirm the address, and what the hosts are told.
 */
export async function sendSaveTheDate(db: TestDb, familyId: string) {
  const { calls, layer } = fakeKeyedEmail();
  const result = await Effect.runPromise(
    guestCommsService
      .send(
        {
          weddingId: BOOTSTRAP_WEDDING_ID,
          kind: "save_the_date",
          households: [familyId],
          hostOsnProfileId: "usr_dev_bootstrap_owner",
          compose: () => ({
            template: "guest-address-confirmation",
            data: { confirmUrl: KIND_MAIL },
          }),
        },
        {
          links: {
            apiOrigin: "http://localhost",
            keys: guestLinkKeysFor("guest-link-secret-for-tests-0123456789")!,
            privacyNoticeUrl: "https://invite.example.test/privacy",
          },
        },
      )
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
