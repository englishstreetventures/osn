import type { SupportPlace } from "@cire/ui/lib/support-requests";

const PAGE_WORDS = {
  "vendor/listings": "Listings",
  "vendor/listing": "Listing",
  "vendor/availability": "Availability",
  "vendor/billing": "Billing",
  "vendor/enquiries": "Enquiries",
  "vendor/help": "A general question",
} as const;

/** The key support knows a view by. */
export type HelpPageKey = keyof typeof PAGE_WORDS;

export const HELP_PAGE_KEYS = Object.keys(PAGE_WORDS) as HelpPageKey[];

/** What a request for help is about: a view, and the organisation open in it. */
export interface HelpPlace extends Pick<SupportPlace, "orgId"> {
  readonly page: HelpPageKey;
  /** The organisation's name. */
  readonly name?: string | undefined;
}

const WORDS: ReadonlyMap<string, string> = new Map(Object.entries(PAGE_WORDS));

/**
 * A view's key in the words the portal calls it by. A request outlives the view
 * it was sent from, so a key the portal does not know reads "Cire".
 */
export const helpPageWords = (key: string): string => WORDS.get(key) ?? "Cire";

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
