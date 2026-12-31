import type { D1Database, SendEmail } from "@cloudflare/workers-types";

/** The Worker's bindings. */
export interface Env {
  readonly DB?: D1Database;
  /** Cloudflare's own mail binding, which sends from the two addresses below and no other. */
  readonly EMAIL?: SendEmail;
  /** `true` lets customers write; any other value, or none, answers them `off`. */
  readonly SUPPORT_ENABLED?: string;
  /** The tier, named in the subject of an email to the owner. */
  readonly OSN_ENV?: string;
  /** Where the inbox is served: the one origin its forms are accepted from. */
  readonly SUPPORT_INBOX_ORIGIN?: string;
  readonly SUPPORT_FROM_CIRE?: string;
  readonly SUPPORT_FROM_MUSUBI?: string;
  /** The page an email links a host to, where they read the answer. */
  readonly SUPPORT_HOST_HELP_URL?: string;
  /** The same for a vendor. */
  readonly SUPPORT_VENDOR_HELP_URL?: string;
  /** The same for a Musubi account. */
  readonly SUPPORT_ACCOUNT_HELP_URL?: string;
  /** The Cloudflare Access team's host alone, `<team>.cloudflareaccess.com`. */
  readonly SUPPORT_ACCESS_TEAM?: string;
  /** The audience tag of the Access application that guards the inbox. */
  readonly SUPPORT_ACCESS_AUD?: string;
  /** The one address that may open the inbox, and where alerts go. */
  readonly SUPPORT_OPERATOR_EMAIL?: string;
}

/** What the inbox checks a request against. `team` is a bare host in lower case. */
export interface InboxConfig {
  readonly team: string;
  readonly audience: string;
  readonly operator: string;
  readonly origin: string;
}

const BARE_HOST =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const settingOf = (value: string | undefined): string | null => value?.trim() || null;

const hostOf = (value: string | undefined): string | null => {
  const host = settingOf(value)?.toLowerCase() ?? "";
  return BARE_HOST.test(host) ? host : null;
};

const originOf = (value: string | undefined): string | null => {
  const origin = settingOf(value);
  if (origin === null || !URL.canParse(origin)) return null;
  const url = new URL(origin);
  const served = url.protocol === "https:" || url.protocol === "http:";
  return served && url.origin === origin ? origin : null;
};

/**
 * Reads the inbox's settings, or null while any is missing or blank. A team
 * that is not a bare host counts as missing, since it goes into the address of
 * the signing keys and into the page's Content-Security-Policy. So does an
 * origin that is not one as a browser writes it, such as `null`, which a form
 * can send.
 */
export const inboxConfigOf = (env: Env): InboxConfig | null => {
  const team = hostOf(env.SUPPORT_ACCESS_TEAM);
  const audience = settingOf(env.SUPPORT_ACCESS_AUD);
  const operator = settingOf(env.SUPPORT_OPERATOR_EMAIL);
  const origin = originOf(env.SUPPORT_INBOX_ORIGIN);
  return team === null || audience === null || operator === null || origin === null
    ? null
    : { team, audience, operator, origin };
};
