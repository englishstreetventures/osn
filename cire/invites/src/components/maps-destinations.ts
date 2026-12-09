import { GOOGLE_MAPS_SEARCH, organiserMapsUrl, venueQuery } from "./event-details";
import type { EventSummary } from "./types";

const MAPS_PROVIDERS = ["google", "apple", "waze"] as const;
type MapsProvider = (typeof MAPS_PROVIDERS)[number];

const PROVIDER_LABEL = {
  google: "Google Maps",
  apple: "Apple Maps",
  waze: "Waze",
} as const satisfies Record<MapsProvider, string>;

const SEARCH = {
  google: (q) => `${GOOGLE_MAPS_SEARCH}${q}`,
  apple: (q) => `https://maps.apple.com/?q=${q}`,
  waze: (q) => `https://waze.com/ul?q=${q}&navigate=yes`,
} as const satisfies Record<MapsProvider, (q: string) => string>;

const GOOGLE_DOMAINS = [
  "google.com",
  "google.co.uk",
  "google.com.au",
  "google.co.nz",
  "google.ca",
  "google.ie",
  "google.de",
  "google.fr",
  "google.es",
  "google.it",
  "google.nl",
  "google.co.in",
  "google.com.sg",
  "google.co.za",
  "google.com.br",
  "google.co.jp",
] as const;

const GOOGLE_HOSTS: ReadonlySet<string> = new Set(
  GOOGLE_DOMAINS.flatMap((domain) => [domain, `www.${domain}`, `maps.${domain}`]),
);

function providerOf(url: URL): MapsProvider | null {
  const host = url.hostname;
  if (GOOGLE_HOSTS.has(host)) {
    return host.startsWith("maps.") || url.pathname.startsWith("/maps") ? "google" : null;
  }
  if (host === "maps.app.goo.gl" || host === "g.page") return "google";
  if (host === "goo.gl") return url.pathname.startsWith("/maps/") ? "google" : null;
  if (host === "maps.apple.com" || host.endsWith(".maps.apple.com") || host === "maps.apple") {
    return "apple";
  }
  if (host === "waze.com" || host.endsWith(".waze.com")) return "waze";
  return null;
}

/** One way to open the venue in a map: its words, and where it goes. */
interface MapsDestination {
  label: string;
  href: string;
}

/**
 * Every map "Open in maps" offers for the venue: Google Maps, Apple Maps and
 * Waze, each searching for {@link venueQuery}, `encodeURIComponent`-escaped.
 *
 * The organiser's own http(s) `mapsUrl` — a pinned entrance or car park —
 * takes the place of the provider whose link it is ({@link providerOf}); a
 * link to any other site leads the list as "Venue map". With nothing to search
 * for, the organiser's link is the whole list, and with neither the list is
 * empty. So it has something in it exactly when `resolveMapsUrl` does, which
 * is what `hasVenue` and the venue row ask.
 */
export function mapsDestinations(
  event: Pick<EventSummary, "mapsUrl" | "address" | "venueName">,
): MapsDestination[] {
  const direct = organiserMapsUrl(event);
  const own = direct ? providerOf(direct.url) : null;
  const query = venueQuery(event);
  const q = query ? encodeURIComponent(query) : null;
  const out: MapsDestination[] = [];
  if (direct && !own) out.push({ label: "Venue map", href: direct.text });
  for (const provider of MAPS_PROVIDERS) {
    if (direct && provider === own) {
      out.push({ label: PROVIDER_LABEL[provider], href: direct.text });
    } else if (q) {
      out.push({ label: PROVIDER_LABEL[provider], href: SEARCH[provider](q) });
    }
  }
  return out;
}
