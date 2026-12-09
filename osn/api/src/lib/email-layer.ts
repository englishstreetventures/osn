import {
  cloudflareSenderProblem,
  makeCloudflareEmailLive,
  makeLogEmailLive,
  makeNoopEmailLive,
  makeResendEmailLive,
  resendApiUrlProblem,
  type EmailService,
} from "@shared/email";
import { Effect, Layer } from "effect";

/**
 * The vars this selector reads, named. Both entries hand over their whole env —
 * `process.env` on Bun, the Workers `env` binding on workerd — and both are
 * supersets of this shape, so they pass structurally with no cast.
 */
type EmailEnv = {
  readonly OSN_ENV?: string;
  readonly OSN_EMAIL_FROM?: string;
  readonly OSN_EMAIL_OPTIONAL?: string;
  readonly RESEND_API_KEY?: string;
  readonly RESEND_API_URL?: string;
  readonly CLOUDFLARE_ACCOUNT_ID?: string;
  readonly CLOUDFLARE_EMAIL_API_TOKEN?: string;
};

const isNonLocal = (env: EmailEnv): boolean => !!env.OSN_ENV && env.OSN_ENV !== "local";

const EMAIL_OPTIONAL_VAR = "OSN_EMAIL_OPTIONAL";

/** Truthy strings that enable the degraded-email opt-in. */
export const isEmailOptionalOptIn = (raw: string | undefined): boolean => {
  if (raw === undefined) return false;
  const v = raw.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes" || v === "on";
};

/**
 * Pick the `EmailService` layer for this deployment from the env, emitting a
 * loud warning through `observabilityLayer` when (and only when) it selects the
 * degraded no-op transport. Throws when creds are absent in a non-local env and
 * the operator has NOT explicitly opted in (the fail-closed default).
 */
export function selectEmailLayer(
  env: EmailEnv,
  observabilityLayer: Layer.Layer<never>,
): Layer.Layer<EmailService> {
  const resendApiKey = env.RESEND_API_KEY;
  const resendApiUrl = env.RESEND_API_URL?.trim() || undefined;
  const cfAccountId = env.CLOUDFLARE_ACCOUNT_ID;
  const cfEmailToken = env.CLOUDFLARE_EMAIL_API_TOKEN;

  if (resendApiUrl !== undefined) {
    if (isNonLocal(env)) {
      throw new Error(
        "RESEND_API_URL is for local emulation only and must not be set in a non-local " +
          "environment — unset it so osn-api sends through Resend itself.",
      );
    }
    const problem = resendApiUrlProblem(resendApiUrl);
    if (problem !== null) throw new Error(`RESEND_API_URL ${problem}`);
  }

  if (resendApiKey && (isNonLocal(env) || resendApiUrl !== undefined)) {
    return makeResendEmailLive({
      apiKey: resendApiKey,
      fromAddress: env.OSN_EMAIL_FROM,
      apiUrl: resendApiUrl,
    });
  }

  if (cfAccountId && cfEmailToken) {
    if (env.OSN_EMAIL_FROM !== undefined) {
      const problem = cloudflareSenderProblem(env.OSN_EMAIL_FROM);
      if (problem !== null) throw new Error(`OSN_EMAIL_FROM ${problem}`);
    }
    return makeCloudflareEmailLive({
      accountId: cfAccountId,
      apiToken: cfEmailToken,
      fromAddress: env.OSN_EMAIL_FROM,
    });
  }

  if (!isNonLocal(env)) {
    return makeLogEmailLive().layer;
  }

  if (isEmailOptionalOptIn(env[EMAIL_OPTIONAL_VAR])) {
    Effect.runSync(
      Effect.logWarning(
        "EMAIL DEGRADED: no real email provider configured (RESEND_API_KEY and " +
          "CLOUDFLARE_ACCOUNT_ID/CLOUDFLARE_EMAIL_API_TOKEN all absent) and " +
          `${EMAIL_OPTIONAL_VAR} is set — booting with a NO-OP email transport. ` +
          "Transactional mail will NOT be delivered: OTP step-up codes, email-change " +
          "OTPs, and every security-notice email are all DISCARDED. Passkey login is " +
          "primary and unaffected. Re-enable by setting RESEND_API_KEY (preferred) and unsetting " +
          `${EMAIL_OPTIONAL_VAR}.`,
      ).pipe(Effect.provide(observabilityLayer)),
    );
    return makeNoopEmailLive();
  }

  throw new Error(
    "RESEND_API_KEY (preferred) or CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_EMAIL_API_TOKEN " +
      "must be set in non-local environments. To deploy WITHOUT email (degraded), set " +
      `${EMAIL_OPTIONAL_VAR}=true explicitly — transactional mail will then be discarded, ` +
      "not delivered.",
  );
}
