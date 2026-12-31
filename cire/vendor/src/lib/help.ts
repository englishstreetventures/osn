import type { SupportPlace } from "@cire/ui/lib/support-requests";

/** The key of a request about no view. */
export const HELP_PAGE = "vendor/help";

/** The key support knows a view by. */
export type HelpPageKey =
  | "vendor/listings"
  | "vendor/listing"
  | "vendor/availability"
  | "vendor/billing"
  | "vendor/enquiries"
  | typeof HELP_PAGE;

/** What a request for help is about: a view, and the organisation open in it. */
export interface VendorHelpPlace extends Pick<SupportPlace, "orgId"> {
  readonly page: HelpPageKey;
}

/** The Help page's address: the list at `#/help`, one request at `#/help/<id>`. */
export interface HelpRoute {
  readonly ticketId: string | undefined;
}

/** Reads the Help page's address, or `null` for any other page's. */
export function parseHelpHash(hash: string): HelpRoute | null {
  const found = /^#\/help(?:\/([^/]+))?\/?$/.exec(hash);
  if (!found) return null;
  try {
    return { ticketId: found[1] === undefined ? undefined : decodeURIComponent(found[1]) };
  } catch {
    return { ticketId: undefined };
  }
}

export const helpHash = (ticketId?: string): string =>
  ticketId === undefined ? "#/help" : `#/help/${encodeURIComponent(ticketId)}`;
