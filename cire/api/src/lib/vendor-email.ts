import { EmailService } from "@shared/email";
import { Effect } from "effect";

interface ClaimInviteEmailInput {
  /** Vendor's email address. */
  readonly to: string;
  /** The full claim URL the vendor follows to take ownership of their listing. */
  readonly claimUrl: string;
  /** Vendor's display name for the greeting (may be empty string). */
  readonly vendorName: string;
}

/**
 * Best-effort email to a vendor with their listing claim link.
 *
 * Requires `EmailService` in the Effect context. Swallows all errors and
 * resolves to whether the transport accepted the send.
 */
export function sendClaimInviteEmail(
  input: ClaimInviteEmailInput,
): Effect.Effect<boolean, never, EmailService> {
  return Effect.gen(function* () {
    const emailSvc = yield* EmailService;
    yield* emailSvc.send({
      template: "vendor-claim-invite",
      to: input.to,
      data: { claimUrl: input.claimUrl, vendorName: input.vendorName },
    });
    return true;
  }).pipe(
    Effect.catchCause(() =>
      Effect.logWarning("[vendor-email] claim-invite send failed — continuing without email").pipe(
        Effect.annotateLogs({ reason: "transport_error", template: "vendor-claim-invite" }),
        Effect.as(false),
      ),
    ),
  );
}
