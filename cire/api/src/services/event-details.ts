import type { events } from "@cire/db";

import type { PaletteSwatch, ParsedEvent, RunOfShowItem } from "../schemas/import";
import { decodePalette, safeHttpUrl } from "./claim";
import { runOfShowFrom } from "./run-of-show";

type TextField =
  | "name"
  | "startAt"
  | "endAt"
  | "timezone"
  | "venueName"
  | "address"
  | "description"
  | "dressCodeDescription"
  | "gettingThere"
  | "childrenPolicy"
  | "plusOnePolicy"
  | "guestPolicyNote";

type LinkField = "mapsUrl" | "pinterestUrl";

/**
 * A stored event as {@link compareEvent} reads it. A column the caller did not
 * read is absent, and compares as unchanged. `runOfShow` is a
 * `runOfShowColumn` value.
 */
export type StoredEvent = Partial<
  Pick<typeof events.$inferSelect, TextField | LinkField | "dressCodePalette" | "city" | "country">
> & { readonly runOfShow?: string | null };

type Detail = string | null | undefined;

const text = (value: Detail): Detail => (value == null ? value : value.trim() || null);

const link = (value: Detail): Detail => (value == null ? value : text(safeHttpUrl(value)));

const palette = (swatches: readonly PaletteSwatch[] | null): Detail =>
  swatches === null || swatches.length === 0
    ? null
    : JSON.stringify(swatches.map(({ name, color }) => [name.trim(), color.trim()]));

const place = (city: Detail, country: Detail): Detail =>
  city == null || country == null ? null : JSON.stringify([text(city), country]);

const runOfShow = (items: readonly RunOfShowItem[]): Detail =>
  items.length === 0 ? null : JSON.stringify(items.map(({ time, label }) => [time, label.trim()]));

interface ComparedDetail {
  readonly warnedAs: string | null;
  readonly stored: (event: StoredEvent) => Detail;
  readonly sent: (event: ParsedEvent) => Detail;
}

const textDetail = (warnedAs: string | null, field: TextField): ComparedDetail => ({
  warnedAs,
  stored: (event) => text(event[field]),
  sent: (event) => text(event[field]),
});

const linkDetail = (warnedAs: string, field: LinkField): ComparedDetail => ({
  warnedAs,
  stored: (event) => link(event[field]),
  sent: (event) => link(event[field]),
});

const DETAILS: readonly ComparedDetail[] = [
  textDetail(null, "name"),
  textDetail(null, "startAt"),
  textDetail(null, "timezone"),
  textDetail("venue name", "venueName"),
  textDetail("address", "address"),
  {
    warnedAs: "city",
    stored: (event) => (event.city === undefined ? undefined : place(event.city, event.country)),
    sent: (event) => event.place && place(event.place.city, event.place.country),
  },
  textDetail("description", "description"),
  textDetail("dress code", "dressCodeDescription"),
  {
    warnedAs: "dress code palette",
    stored: (event) =>
      event.dressCodePalette === undefined
        ? undefined
        : palette(decodePalette(event.dressCodePalette).palette),
    sent: (event) => palette(event.dressCodePalette),
  },
  linkDetail("Maps link", "mapsUrl"),
  linkDetail("Pinterest link", "pinterestUrl"),
  textDetail("end time", "endAt"),
  {
    warnedAs: "run of show",
    stored: (event) =>
      event.runOfShow === undefined ? undefined : runOfShow(runOfShowFrom(event.runOfShow)),
    sent: (event) => event.runOfShow && runOfShow(event.runOfShow),
  },
  textDetail("getting-there notes", "gettingThere"),
  textDetail("children policy", "childrenPolicy"),
  textDetail("plus-one policy", "plusOnePolicy"),
  textDetail("guest policy note", "guestPolicyNote"),
];

interface EventComparison {
  readonly changed: boolean;
  readonly cleared: readonly string[];
}

/**
 * Compares a stored event with the one a change sends in its place. Each
 * detail counts as the portal is sent it: text trimmed, blank the same as
 * null, a city and its country as one, a link that is not http(s) and a palette
 * that does not parse the same as none. So a value the portal never saw is not
 * reported lost by a save that could not send it back. A field the change
 * leaves out is unchanged, and `sortOrder` is not a detail. `cleared` names the
 * details it clears, in the words a warning uses.
 */
export function compareEvent(stored: StoredEvent, sent: ParsedEvent): EventComparison {
  const cleared: string[] = [];
  let changed = false;
  for (const detail of DETAILS) {
    const was = detail.stored(stored);
    const next = detail.sent(sent);
    if (was === undefined || next === undefined || was === next) continue;
    changed = true;
    if (next === null && detail.warnedAs !== null) cleared.push(detail.warnedAs);
  }
  return { changed, cleared };
}
