import { weddingInviteCustomisations } from "@cire/db";
import { invitationPageUrl, inviteOpeningLine } from "@cire/guest-email";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { DbService, dbQuery } from "../db";
import type { HostSend } from "./guest-comms";

/** Whom an invite goes to, for which host, and where the invitation page is. */
export interface InviteMail extends Pick<
  HostSend,
  "weddingId" | "households" | "hostOsnProfileId"
> {
  /** The guest site's origin (`WEB_ORIGIN`'s first entry). */
  readonly webOrigin: string;
}

export const inviteMailService = {
  /**
   * The send of the invitation (`invite_live`) to `households`: the text a host
   * copies by hand (`buildInviteMessage`), as an email. Each seat gets its own
   * household's code, which the pipeline reads with the address it goes to.
   *
   * The invitation page is linked whatever the wedding's slug, unlike in the email
   * a guest's own save sends: the hosts chose this household, and say that they may
   * write to its addresses or had them from a guest who holds its code.
   */
  request({
    weddingId,
    households,
    hostOsnProfileId,
    webOrigin,
  }: InviteMail): Effect.Effect<HostSend, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [saved] = yield* dbQuery(() =>
        db
          .select({ line: weddingInviteCustomisations.inviteMessage })
          .from(weddingInviteCustomisations)
          .where(eq(weddingInviteCustomisations.weddingId, weddingId))
          .all(),
      );
      const origin = webOrigin.replace(/\/+$/, "");
      const send: HostSend = {
        weddingId,
        kind: "invite_live",
        households,
        hostOsnProfileId,
        compose: ({ familyCode, weddingName, weddingSlug }) => ({
          template: "guest-invite",
          data: {
            message: inviteOpeningLine(weddingName, saved?.line),
            invitationUrl: invitationPageUrl(origin, weddingSlug),
            familyCode,
          },
        }),
      };
      return send;
    }).pipe(Effect.withSpan("cire.invite_mail.request"));
  },
};
