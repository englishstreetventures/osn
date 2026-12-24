import { hasVisibleText } from "./questions";

/** One of the couple's events as a vendor holds it: its calendar day, and its name when they sent that too. */
export interface EnquiryEventDetail {
  readonly date: string;
  readonly name?: string;
}

/**
 * What a couple chose to send with an enquiry, as it was when they sent it. A
 * detail they left out has no key, so nothing says that it was left out.
 */
export interface EnquiryDetails {
  readonly events?: readonly EnquiryEventDetail[];
  readonly area?: string;
  readonly guestCount?: number;
}

/** Longest area, in UTF-16 code units after {@link cleanLine}: a suburb or town, not an address. */
export const MAX_AREA_CHARS = 80;

/** Longest event name a vendor is sent, in characters; a longer one is cut by {@link eventNameToSend}. */
export const MAX_EVENT_NAME_CHARS = 120;

/** Most guests an enquiry can say. */
export const MAX_ENQUIRY_GUESTS = 10_000;

/**
 * What a couple is told as they choose to send their events' names, and the
 * version that names those words. A name can reveal religion or ethnic origin
 * (GDPR Art. 9), so the tick is their explicit consent.
 *
 * The composer draws `label` and `text` at the tick and sends `version` with
 * the enquiry. The API stores a name only when the version sent is this one,
 * and stamps it into `vendor_enquiries.shared_names_consent_version`. So a
 * portal and an API built from different commits cannot store evidence naming
 * words that were not on screen: a mismatch is refused.
 *
 * Changing `label` or `text` means changing `version` in the same commit
 * (`tests/event-names-consent.test.ts` pins them together), and with it the
 * enquiry-details row of `wiki/compliance/data-map.md` and the version
 * `tools/e2e/tests/support/cire-enquiry-details.ts` expects.
 */
export const EVENT_NAMES_CONSENT = {
  version: "2026-12-23",
  /** The tick's own words, for one name or for several. */
  label: (names: number): string =>
    names > 1 ? "Send the event names too" : "Send the event name too",
  /** The line under the tick. */
  text: "A name can show your faith or culture.",
} as const;

const GAPS = /[\p{Cc}\p{Zl}\p{Zp}ᅟᅠㅤﾠ⠀\s]+/gu;
const UNSEEN = /(?![‌‍])\p{Cf}/gu;

/**
 * Text as one line a reader sees whole: control characters, line breaks and
 * blank letters become one space, format characters that hide or reorder text
 * go, and the ends are trimmed. The zero-width joiners stay, since scripts and
 * emoji need them. `""` when nothing would draw.
 */
export function cleanLine(value: string): string {
  const line = value.replace(UNSEEN, "").normalize("NFC").replace(GAPS, " ").trim();
  return hasVisibleText(line) ? line : "";
}

/** An event's name as a vendor would be sent it: one clean line, cut at {@link MAX_EVENT_NAME_CHARS} with an ellipsis. */
export function eventNameToSend(name: string): string {
  const characters = [...cleanLine(name)];
  return characters.length <= MAX_EVENT_NAME_CHARS
    ? characters.join("")
    : `${characters
        .slice(0, MAX_EVENT_NAME_CHARS - 1)
        .join("")
        .trimEnd()}…`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "June",
  "July",
  "Aug",
  "Sept",
  "Oct",
  "Nov",
  "Dec",
] as const;
const MONTH_OFFSETS = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4] as const;

function partsOf(day: string): { year: number; month: number; date: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const length = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  return month >= 1 && month <= 12 && date >= 1 && date <= length ? { year, month, date } : null;
}

/** Whether `day` is a `YYYY-MM-DD` that the calendar holds. */
export function isRealDay(day: string): boolean {
  return partsOf(day) !== null;
}

/**
 * "Sat, 6 Mar 2027" for a `YYYY-MM-DD` day, or the day as given when the
 * calendar does not hold it. Spelled here rather than by `Intl`, whose month
 * names differ between a Worker and a browser, so an email prints the words
 * the couple read before they sent it.
 */
export function formatEventDay(day: string): string {
  const parts = partsOf(day);
  if (!parts) return day;
  const { year, month, date } = parts;
  const y = month < 3 ? year - 1 : year;
  const weekday =
    (y +
      Math.floor(y / 4) -
      Math.floor(y / 100) +
      Math.floor(y / 400) +
      MONTH_OFFSETS[month - 1]! +
      date) %
    7;
  return `${WEEKDAYS[weekday]}, ${date} ${MONTHS[month - 1]} ${year}`;
}

/**
 * The choices as they are sent and stored: an empty one gone, and a day without
 * a name gone when another event already gives it. `undefined` when nothing is
 * left. The composer's preview and the server both read through this, so the
 * two cannot differ.
 */
export function packDetails(chosen: {
  readonly events?: readonly EnquiryEventDetail[];
  readonly area?: string;
  readonly guestCount?: number;
}): EnquiryDetails | undefined {
  const picked = chosen.events ?? [];
  const named = new Set(picked.filter((e) => e.name).map((e) => e.date));
  const events: EnquiryEventDetail[] = [];
  for (const { date, name } of picked) {
    if (name) {
      events.push({ date, name });
    } else if (!named.has(date)) {
      named.add(date);
      events.push({ date });
    }
  }
  const details: { -readonly [K in keyof EnquiryDetails]: EnquiryDetails[K] } = {};
  if (events.length > 0) details.events = events;
  if (chosen.area) details.area = chosen.area;
  if (chosen.guestCount !== undefined) details.guestCount = chosen.guestCount;
  return Object.keys(details).length > 0 ? details : undefined;
}

/** One detail as every surface prints it: a label and what stands under it. */
export interface DetailRow {
  readonly label: string;
  readonly values: readonly string[];
}

const guestsText = (count: number): string => `About ${count.toLocaleString("en-AU")}`;

const eventText = ({ date, name }: EnquiryEventDetail): string =>
  name ? `${name} on ${formatEventDay(date)}` : formatEventDay(date);

/** The details as labelled rows, in one order everywhere. A detail left out has no row. */
export function detailRows(details: EnquiryDetails): DetailRow[] {
  const rows: DetailRow[] = [];
  const events = details.events ?? [];
  if (events.length > 0) {
    const noun = events.some((e) => e.name) ? "Event" : "Date";
    rows.push({ label: events.length > 1 ? `${noun}s` : noun, values: events.map(eventText) });
  }
  if (details.area) rows.push({ label: "Area", values: [details.area] });
  if (details.guestCount !== undefined) {
    rows.push({ label: "Guests", values: [guestsText(details.guestCount)] });
  }
  return rows;
}

/** The details on one line, for a row of an inbox. `""` when there are none. */
export function detailLine(details: EnquiryDetails): string {
  const { events = [], area, guestCount } = details;
  return [
    ...events.map(eventText),
    ...(area ? [area] : []),
    ...(guestCount === undefined
      ? []
      : [`${guestsText(guestCount)} ${guestCount === 1 ? "guest" : "guests"}`]),
  ].join(" · ");
}

/** Where an event is held: what no enquiry may carry. */
export interface EventPlace {
  readonly venueName: string | null;
  readonly address: string | null;
  readonly mapsUrl: string | null;
}

const LINK = /:\/\/|\bwww\.|[\p{L}\p{N}]\.(?:com|net|org|co|io|gl|app|au|nz|uk)\b/iu;
const HOST_AND_PATH = /[\p{L}\p{N}]\.\p{L}{2,}\//u;
const SHORT_WORD = /\b(?:St|Mt|Pt|Ft|Mrs?|Ms|Dr)\.(?=\p{Lu})/gu;
const UNSPACED =
  /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
const HIDDEN = /\p{Default_Ignorable_Code_Point}/gu;
const APOSTROPHES = /['’‘‛ʼʻ`´′]/gu;
const LATIN_ACCENTS = /[\u0300-\u036f]/gu;
const NUMBER_THEN_STREET = /(?:^| )((?:\d+\p{L}? )+)(\d*\p{L}[\p{L}\p{M}\p{N}]*)/gu;
const STREET_THEN_NUMBER = /^(?:[\p{L}\p{M}]+ )*([\p{L}\p{M}]+)((?: \d{1,3}\p{L}?)+)(?= |$)/u;
const NUMBER_ALONE = /^(?:no )?(\d{1,3}\p{L}?)$/u;
const NOT_A_STREET =
  /^(?:apartment|apt|block|building|district|etage|flat|floor|gate|hall|halle|haus|house|level|lot|no|og|phase|quan|room|saal|sector|shop|stock|suite|tower|unit|villa|ward|zone)$/u;
const NUMBER_THEN_STREET_NAME = /^(?:\d{1,3}\p{L}? )+(\p{L}[\p{L}\p{M}]*) \p{L}/u;
const UNSPACED_STREET = /\p{L}{1,3}\d+/gu;
const STATE = /^ \p{L}{2,3}$/u;
const MAX_STREETS = 8;
const MAX_PLACE_CHARS = 500;

const shown = (text: string): string => cleanLine(text).replace(HIDDEN, "");

const wordsOf = (text: string): string =>
  shown(text)
    .replace(APOSTROPHES, "")
    .normalize("NFKD")
    .replace(LATIN_ACCENTS, "")
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("ß", "ss")
    .replace(/strasse(?!\p{L})/gu, "str")
    .replaceAll("&", " and ")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

const withoutThe = (words: string): string =>
  words
    .split(" ")
    .filter((word) => word !== "the")
    .join(" ");

const partsOfPlace = (place: string): string[] =>
  place
    .split(/[,;\r\n]/)
    .map(wordsOf)
    .filter(Boolean);

function venueNames(venueName: string, address: string): string[] {
  const whole = wordsOf(venueName);
  const first = wordsOf(venueName.split(/[,(]/, 1)[0]!);
  const isTown =
    STATE.test(whole.slice(first.length)) &&
    partsOfPlace(address)
      .slice(1)
      .some((part) => `${part} `.startsWith(`${whole} `));
  const shorter = [withoutThe(whole), ...(isTown ? [] : [first, withoutThe(first)])];
  return [whole, ...shorter.filter((name) => name.includes(" "))];
}

function streetBeforeNumber(lines: readonly string[]): string[] {
  for (const line of lines) {
    const [, street, numbers] = STREET_THEN_NUMBER.exec(line) ?? [];
    if (street !== undefined && !NOT_A_STREET.test(street)) {
      return numbers!
        .trim()
        .split(" ")
        .map((number) => `${street} ${number}`);
    }
    const named = NUMBER_THEN_STREET_NAME.exec(line)?.[1];
    if (named !== undefined && !NOT_A_STREET.test(named)) return [];
  }
  return [];
}

function streetsIn(address: string): string[] {
  const parts = partsOfPlace(address).map(withoutThe).filter(Boolean);
  const lines = parts.flatMap((part, i) => {
    const alone = NUMBER_ALONE.exec(part)?.[1];
    return alone === undefined
      ? [part]
      : [`${parts[i - 1] ?? ""} ${alone}`, `${alone} ${parts[i + 1] ?? ""}`];
  });
  const afterNumber = lines
    .flatMap((line) => [...line.matchAll(NUMBER_THEN_STREET)])
    .flatMap(([, numbers, street]) =>
      numbers!
        .trim()
        .split(" ")
        .map((number) => `${number} ${street}`),
    );
  const unspaced = parts
    .filter((part) => UNSPACED.test(part))
    .flatMap((part) => part.match(UNSPACED_STREET) ?? []);
  return [...streetBeforeNumber(lines), ...afterNumber, ...unspaced].slice(0, MAX_STREETS);
}

/**
 * A test of whether a text gives away where one of `events` is held: it holds a
 * link, an event's venue name, or a street number of its address beside the
 * word that stands next to it. Spelling that people vary does not hide one:
 * capitals, accents, apostrophes, "&", "the", the word for the street, a hidden
 * character. A suburb or town does not match, unless a venue is named after it
 * or cannot be told apart from it.
 * Not recognised: a street with no number, an address that is none of
 * `events`' own, one written the other way round from the stored one, and a
 * number after its street when another street comes before it in the address.
 * The events are read once, however many texts are then tested.
 */
export function placeFinder(events: readonly EventPlace[]): (text: string) => boolean {
  const places = new Set(
    events.flatMap((event) => {
      const [venue, address, map] = [event.venueName, event.address, event.mapsUrl].map((place) =>
        (place ?? "").slice(0, MAX_PLACE_CHARS),
      );
      return [...venueNames(venue!, address!), ...streetsIn(address!), wordsOf(map!)].filter(
        Boolean,
      );
    }),
  );
  const needles = [...places].map((place) => (UNSPACED.test(place) ? place : ` ${place} `));
  return (text) => {
    const held = shown(text).slice(0, MAX_PLACE_CHARS);
    const asRead = held.normalize("NFKC");
    if (LINK.test(asRead) || HOST_AND_PATH.test(asRead.replace(SHORT_WORD, ""))) return true;
    const words = wordsOf(held);
    const spellings = ` ${words} | ${withoutThe(words)} `;
    return needles.some((place) => spellings.includes(place));
  };
}

/** {@link placeFinder} for one text. */
export const namesPlace = (text: string, events: readonly EventPlace[]): boolean =>
  placeFinder(events)(text);
