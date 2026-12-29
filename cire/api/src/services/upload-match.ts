import { events, families, guestEvents, guests } from "@cire/db";
import { jsonEachIn } from "@shared/db-utils";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { Effect, type Types } from "effect";

import { DbService, dbQuery } from "../db";
import {
  MAX_ABOUT_LENGTH,
  type DesiredFamily,
  type DesiredGuest,
  type ParsedEvent,
  type Provenance,
  type RowAnswer,
} from "../schemas/import";
import { normaliseName } from "./guest-event-validation";
import { parseGuestsCsv, type SpreadsheetParseError } from "./spreadsheet";
import { householdName, listed, shown, type Listed, type WithJoyFileReport } from "./withjoy";

/** Who each guest of a WithJoy file is, as the preview tells and asks the couple. */
export interface WhoIsWho {
  /** Is the file's guest the one in Cire, or someone new? Every one of them is
   *  listed, and an apply waits for each `answer`. */
  readonly identity: readonly {
    /** Sent back in `answers`, with `about`. */
    readonly row: number;
    readonly about: string;
    readonly now: string;
    readonly was: string;
    readonly fileWith: readonly string[];
    readonly with: readonly string[];
    readonly answer: "same" | "new" | null;
  }[];
  /** Guests who are with other people in the file than in Cire. */
  readonly regrouped: readonly {
    readonly row: number;
    readonly about: string;
    readonly guest: string;
    readonly with: readonly string[];
    readonly fileWith: readonly string[];
    /** Who Move would put them with, given the other answers. */
    readonly joins: readonly string[];
    /** When `joins` is empty: who stays with their party. */
    readonly inTheWay: readonly string[];
    readonly answer: "keep" | "move";
  }[];
  /** Guests new to a wedding that has guests from WithJoy already. */
  readonly added: Listed<string>;
  /** Guests the file has at events they are not invited to in Cire. */
  readonly notInvited: Listed<{ readonly guest: string; readonly events: readonly string[] }>;
  readonly leaving: Listed<string>;
  /** New guests who start without the party's guests who are in Cire already. */
  readonly apart: Listed<string>;
  /** Guests of the file who are in Cire as somebody's plus-one. */
  readonly plusOnes: Listed<string>;
  /** Households this upload leaves with nobody in them. */
  readonly emptied: Listed<string>;
}

/** What the preview says about a WithJoy file. */
export type WithJoyReport = WithJoyFileReport & WhoIsWho;

/** A household as the matching reads it. */
export interface StoredHousehold {
  readonly id: string;
  readonly familyName: string;
  readonly source: Provenance;
}

/** A guest as the matching reads them. */
export interface StoredGuest {
  readonly id: string;
  readonly familyId: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly nickname: string | null;
  readonly sortOrder: number;
  readonly source: Provenance;
  readonly externalId: string | null;
  readonly plusOneOf: string | null;
}

/** The wedding as the matching reads it: households oldest first, and the
 *  guests of each in its own order. */
export interface StoredWedding {
  readonly households: readonly StoredHousehold[];
  readonly guests: readonly StoredGuest[];
  readonly invitations: readonly {
    readonly guestId: string;
    readonly eventId: string;
    readonly eventName: string;
  }[];
}

/** What else {@link settleGuests} goes by. */
export interface SettleOptions {
  /** The couple ticked "also remove guests added by hand". */
  readonly removeManual: boolean;
  /** The events the wedding has once the change is applied. */
  readonly events: readonly Pick<ParsedEvent, "id" | "name">[];
}

/** A WithJoy file with every guest worked out. */
export interface SettledGuests {
  /** The households for the diff: `settled`, each with its row's id. */
  readonly families: readonly DesiredFamily[];
  readonly who: WhoIsWho;
  /** How many `identity` questions have no answer. */
  readonly unanswered: number;
}

const MAX_COMPANIONS = 5;
const MAX_HOLDERS = 50;

interface Name {
  readonly first: string;
  readonly key: string;
  readonly full: boolean;
}

interface Person extends Name {
  readonly guest: DesiredGuest;
  readonly sheetRow: number;
  readonly party: number;
  readonly id: string | null;
  readonly heard: Heard | null;
  readonly declined: readonly string[];
  row: Row | null;
  open: boolean;
}

interface Heard {
  readonly guestId: string;
  readonly person: RowAnswer["person"];
  readonly place: RowAnswer["place"];
}

interface Row extends Name {
  readonly stored: StoredGuest;
  readonly home: number;
  id: string | null;
  held: boolean;
  person: Person | null;
}

type Question = WhoIsWho["identity"][number];

interface Matching {
  readonly parties: readonly (readonly Person[])[];
  readonly homes: readonly (readonly Row[])[];
  readonly shortestAbout: number;
  readonly identity: Map<number, Question>;
}

function nameParts(firstName: string, lastName: string): Name {
  const first = normaliseName(firstName);
  const last = normaliseName(lastName);
  return { first, key: `${first}\n${last}`, full: last.length > 0 };
}

const nameOf = (g: { readonly firstName: string; readonly lastName: string }): string =>
  shown(`${g.firstName} ${g.lastName}`.trim());

const unmatched = (person: Person): boolean => person.row === null;
const free = (row: Row): boolean => row.person === null && !row.held;

function groupBy<T>(items: Iterable<T>, keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

function companions<T>(
  group: readonly T[],
  besides: T,
  name: (member: T) => string,
): readonly string[] {
  const names: string[] = [];
  for (const member of group) {
    if (names.length === MAX_COMPANIONS) break;
    if (member !== besides) names.push(name(member));
  }
  return names;
}

const personName = (person: Person): string => nameOf(person.guest);
const rowName = (row: Row): string => nameOf(row.stored);

const seatOf = ({ stored }: Row): string => `${stored.id} ${stored.familyId}`;

const aboutOf = (person: Person, row: Row): string =>
  [seatOf(row), ...person.declined.filter((id) => id !== row.stored.id)].join(" ");

const personAnswer = (person: Person, row: Row): RowAnswer["person"] =>
  person.heard?.guestId === row.stored.id ? person.heard.person : undefined;

const hasDeclined = (person: Person): boolean => person.declined.length > 0;

const declines = (person: Person, row: Row): boolean =>
  hasDeclined(person) && person.declined.includes(row.stored.id);

type Allows = (person: Person, row: Row) => boolean;

const notDeclined: Allows = (person, row) => !declines(person, row);

const mayAsk: Allows = (person, row) =>
  notDeclined(person, row) && aboutOf(person, row).length <= MAX_ABOUT_LENGTH;

const mayAskAny = ({ shortestAbout }: Matching, { declined }: Person): boolean =>
  declined.reduce((length, id) => length + 1 + id.length, shortestAbout) <= MAX_ABOUT_LENGTH;

function ask(matching: Matching, person: Person, row: Row): void {
  matching.identity.set(person.sheetRow, {
    row: person.sheetRow,
    about: aboutOf(person, row),
    now: personName(person),
    was: rowName(row),
    fileWith: companions(matching.parties[person.party]!, person, personName),
    with: companions(matching.homes[row.home]!, row, rowName),
    answer: personAnswer(person, row) ?? null,
  });
}

function askAgain(matching: Matching): void {
  const rows = rowsByGuest(matching);
  for (const person of matching.parties.flat()) {
    const row = rows.get(person.heard?.guestId ?? "");
    if (row === undefined || matching.identity.has(person.sheetRow)) continue;
    if (person.heard?.person === "new") ask(matching, person, row);
  }
}

function decide(matching: Matching, person: Person, row: Row, certain: boolean): void {
  if (!certain) ask(matching, person, row);
  person.row = row;
  person.open = !certain && personAnswer(person, row) === undefined;
  row.person = person;
}

type Pair = readonly [Person, Row];

const isImported = (row: Row): boolean => row.stored.source === "import";

function inOrder(people: readonly Person[], rows: readonly Row[]): readonly Pair[] {
  const front = rows.filter(isImported).slice(0, people.length);
  const back = rows.filter((row) => !isImported(row)).slice(0, people.length - front.length);
  const last = people.length - back.length;
  return [
    ...front.map((row, i): Pair => [people[i]!, row]),
    ...back.map((row, i): Pair => [people[last + i]!, row]),
  ];
}

function pairOff(
  unordered: readonly Person[],
  rows: readonly Row[],
  allows: Allows,
): readonly Pair[] {
  const people = [
    ...unordered.filter((person) => person.id === null),
    ...unordered.filter((person) => person.id !== null),
  ];
  const pairs = inOrder(people, rows);
  if (pairs.every(([person, row]) => allows(person, row))) return pairs;
  const left = new Set([...rows.filter(isImported), ...rows]);
  const choosy = new Map<Person, Row | undefined>();
  for (const person of people) {
    if (!hasDeclined(person)) continue;
    const row = [...left].find((r) => allows(person, r));
    if (row !== undefined) left.delete(row);
    choosy.set(person, row);
  }
  return [
    ...[...choosy].filter((pair): pair is [Person, Row] => pair[1] !== undefined),
    ...inOrder(
      people.filter((person) => !choosy.has(person)),
      [...left],
    ),
  ];
}

const rowsByGuest = (matching: Matching): ReadonlyMap<string, Row> =>
  new Map(matching.homes.flat().map((row) => [row.stored.id, row]));

function matchById(matching: Matching): void {
  const rowsById = groupBy(
    matching.homes.flat().filter((row) => row.id !== null),
    (row) => row.id!,
  );
  for (const person of matching.parties.flat()) {
    const rows = person.id === null ? undefined : rowsById.get(person.id);
    if (rows === undefined) continue;
    const agrees = rows.find((row) => row.first === person.first);
    const row = agrees ?? rows[0]!;
    for (const other of rows) other.held = other !== row;
    if (agrees !== undefined || mayAsk(person, row)) {
      decide(matching, person, row, agrees !== undefined);
    } else {
      row.id = null;
    }
  }
}

function matchByAnswer(matching: Matching): void {
  const rows = rowsByGuest(matching);
  for (const person of matching.parties.flat()) {
    const row = rows.get(person.heard?.guestId ?? "");
    if (row === undefined || !unmatched(person) || !free(row)) continue;
    if (personAnswer(person, row) === "same") decide(matching, person, row, false);
  }
}

const signature = (names: readonly Name[]): string =>
  names
    .map((n) => n.key)
    .toSorted()
    .join("\t");

function matchSameGuests(matching: Matching): void {
  const parties = groupBy(
    matching.parties.filter((party) => party.every(unmatched)),
    signature,
  );
  const homes = groupBy(
    matching.homes.filter((home) => home.length > 0 && home.every(free)),
    signature,
  );
  for (const [names, alike] of parties) {
    const theirs = homes.get(names) ?? [];
    const imported = theirs.filter((home) => home.every(isImported));
    const taken =
      imported.length === alike.length
        ? imported
        : theirs.length === alike.length && alike[0]!.length > 1
          ? theirs
          : [];
    const inTurn = taken.map((home, i) => pairAll(alike[i]!, home, notDeclined));
    if (inTurn.every((pairs) => pairs !== null)) {
      for (const [person, row] of inTurn.flat()) decide(matching, person, row, true);
      continue;
    }
    const left = [...taken];
    for (const party of [
      ...alike.filter((people) => people.some(hasDeclined)),
      ...alike.filter((people) => !people.some(hasDeclined)),
    ]) {
      for (const [person, row] of takeHome(party, left, notDeclined)) {
        decide(matching, person, row, true);
      }
    }
  }
}

function pairAll(
  people: readonly Person[],
  rows: readonly Row[],
  allows: Allows,
): readonly Pair[] | null {
  const pairs = pairsByKey(people, rows, allows);
  return pairs.length === people.length ? pairs : null;
}

function takeHome(
  people: readonly Person[],
  homes: (readonly Row[])[],
  allows: Allows,
): readonly Pair[] {
  for (const [at, home] of homes.entries()) {
    const pairs = pairAll(people, home, allows);
    if (pairs === null) continue;
    homes.splice(at, 1);
    return pairs;
  }
  return [];
}

function pairsByKey(
  people: readonly Person[],
  rows: readonly Row[],
  allows: Allows,
): readonly Pair[] {
  const rowsBy = groupBy(rows, (row) => row.key);
  return [...groupBy(people, (person) => person.key)].flatMap(([key, alike]) =>
    pairOff(alike, rowsBy.get(key) ?? [], allows),
  );
}

function tokensOf(members: readonly Name[]): string[] {
  const seen = new Map<string, number>();
  return members.map(({ key }) => {
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return `${key}\t${n}`;
  });
}

interface Company {
  readonly party: readonly Person[];
  readonly home: readonly Row[];
  readonly links: number;
}

const heldByOf = <T extends { readonly rows: readonly Name[] }>(
  homes: readonly T[],
): ReadonlyMap<string, readonly T[]> => {
  const heldBy = new Map<string, T[]>();
  for (const home of homes) {
    for (const token of tokensOf(home.rows)) {
      const holders = heldBy.get(token);
      if (holders) holders.push(home);
      else heldBy.set(token, [home]);
    }
  }
  return heldBy;
};

function possibleCompany(matching: Matching): Map<number, Company[]> {
  const homes = matching.homes.map((home, at) => ({ at, rows: home.filter(free) }));
  const heldBy = heldByOf(homes);
  const byShared = new Map<number, Company[]>();
  for (const party of matching.parties) {
    const links = new Map<number, number>();
    for (const { row } of party) {
      if (row !== null) links.set(row.home, (links.get(row.home) ?? 0) + 1);
    }
    const shared = new Map([...links.keys()].map((home) => [home, 0]));
    const common: string[] = [];
    for (const token of tokensOf(party.filter(unmatched))) {
      const holders = heldBy.get(token) ?? [];
      if (holders.length > MAX_HOLDERS) common.push(token);
      else for (const { at } of holders) shared.set(at, (shared.get(at) ?? 0) + 1);
    }
    for (const [at, rare] of shared) {
      const tokens = common.length === 0 ? null : new Set(tokensOf(homes[at]!.rows));
      const names = rare + common.filter((token) => tokens?.has(token)).length;
      const here = links.get(at) ?? 0;
      if (names > 0 && names + here >= 2) {
        addTo(byShared, names + here, { party, home: homes[at]!.rows, links: here });
      }
    }
  }
  return byShared;
}

function addTo<T>(levels: Map<number, T[]>, level: number, item: T): void {
  const at = levels.get(level);
  if (at) at.push(item);
  else levels.set(level, [item]);
}

function matchInCompany(matching: Matching): void {
  const levels = possibleCompany(matching);
  const torn = new Set<Name>();
  const sharedNow = ({ party, home }: Company): readonly Pair[] => {
    const names = new Set((party.length <= home.length ? party : home).map((m) => m.key));
    return pairsByKey(
      party.filter((p) => names.has(p.key) && unmatched(p) && !torn.has(p)),
      home.filter((r) => names.has(r.key) && free(r) && !torn.has(r)),
      notDeclined,
    );
  };

  for (let level = Math.max(0, ...levels.keys()); level >= 2; level -= 1) {
    const fits = new Map<Name, number>();
    const atLevel: { readonly company: Company; readonly pairs: readonly Pair[] }[] = [];
    for (const company of levels.get(level) ?? []) {
      const pairs = sharedNow(company);
      if (pairs.length === 0) continue;
      const total = pairs.length + company.links;
      if (total < level) {
        addTo(levels, total, company);
        continue;
      }
      if (company.links === 0 && !pairs.some(([person]) => person.full)) continue;
      atLevel.push({ company, pairs });
      for (const [person, row] of pairs) {
        fits.set(person, (fits.get(person) ?? 0) + 1);
        fits.set(row, (fits.get(row) ?? 0) + 1);
      }
    }
    for (const [name, n] of fits) if (n > 1) torn.add(name);
    for (const { company, pairs } of atLevel) {
      if (pairs.some(([person, row]) => torn.has(person) || torn.has(row))) {
        addTo(levels, level - 1, company);
        continue;
      }
      for (const [person, row] of pairs) decide(matching, person, row, true);
    }
  }
}

type People = ReadonlySet<Person>;

const asked = (person: Person, plusOnes: People): boolean =>
  unmatched(person) && !plusOnes.has(person);

function matchByFullName(matching: Matching, plusOnes: People): void {
  const rows = matching.homes.flat().filter((row) => row.full && free(row));
  const people = matching.parties
    .flat()
    .filter((p) => p.full && asked(p, plusOnes) && mayAskAny(matching, p));
  for (const [person, row] of pairsByKey(people, rows, mayAsk))
    decide(matching, person, row, false);
}

function partyHomes(matching: Matching): readonly (number | null)[] {
  const held = matching.parties.flatMap((party, at) => {
    const counts = new Map<number, number>();
    for (const { row } of party) {
      if (row !== null) counts.set(row.home, (counts.get(row.home) ?? 0) + 1);
    }
    return [...counts].map(([home, count]) => ({ party: at, home, count }));
  });
  const own: (number | null)[] = matching.parties.map(() => null);
  const taken = new Set<number>();
  for (const { party, home } of held.toSorted(
    (a, b) => b.count - a.count || a.party - b.party || a.home - b.home,
  )) {
    if (own[party] !== null || taken.has(home)) continue;
    own[party] = home;
    taken.add(home);
  }
  return own;
}

const oneHasNoId = (person: Person, row: Row): boolean => person.id === null || row.id === null;

function matchFirstNames(
  matching: Matching,
  own: readonly (number | null)[],
  plusOnes: People,
  agrees: Allows,
): void {
  for (const [at, party] of matching.parties.entries()) {
    const home = own[at] ?? null;
    if (home === null) continue;
    const rowsByFirst = groupBy(matching.homes[home]!.filter(free), (row) => row.first);
    const people = party.filter((p) => unmatched(p) && !plusOnes.has(p));
    for (const [first, [person, ...others]] of groupBy(people, (p) => p.first)) {
      const [row, ...more] = rowsByFirst.get(first) ?? [];
      if (person === undefined || row === undefined || others.length + more.length > 0) continue;
      if (oneHasNoId(person, row) && !declines(person, row) && agrees(person, row)) {
        decide(matching, person, row, true);
      }
    }
  }
}

function matchTheRest(matching: Matching, plusOnes: People): void {
  for (const counts of [isImported, () => true]) {
    const homes = groupBy(
      matching.homes
        .map((home) => home.filter((row) => free(row) && counts(row)))
        .filter((home) => home.length > 0),
      signature,
    );
    for (const party of matching.parties) {
      const people = party.filter((person) => asked(person, plusOnes));
      if (!people.every((person) => mayAskAny(matching, person))) continue;
      for (const [person, row] of takeHome(people, homes.get(signature(people)) ?? [], mayAsk)) {
        decide(matching, person, row, false);
      }
    }
  }
}

function matchTheLast(matching: Matching, own: readonly (number | null)[], plusOnes: People): void {
  for (const [at, party] of matching.parties.entries()) {
    const home = own[at] ?? null;
    if (home === null) continue;
    const [row, ...more] = matching.homes[home]!.filter(free);
    if (row === undefined || more.length > 0) continue;
    const [person, ...others] = party.filter((p) => asked(p, plusOnes) && mayAsk(p, row));
    if (person === undefined || others.length > 0) continue;
    if (oneHasNoId(person, row)) decide(matching, person, row, false);
  }
}

function findPlusOnes(
  matching: Matching,
  own: readonly (number | null)[],
  cire: StoredWedding,
  whereabouts: (inviter: Row) => string | null,
): People {
  const plusOnes = new Set<Person>();
  if (cire.guests.every((g) => g.plusOneOf === null)) return plusOnes;
  const inviters = rowsByGuest(matching);
  const seats = new Map<string, number>();
  for (const g of cire.guests) {
    const inviter = g.plusOneOf === null ? undefined : inviters.get(g.plusOneOf);
    const at = inviter === undefined ? null : whereabouts(inviter);
    const name = nameParts(g.firstName, g.lastName);
    if (at === null || !name.full) continue;
    const seat = `${at}\n${name.key}`;
    seats.set(seat, (seats.get(seat) ?? 0) + 1);
  }
  const people = matching.parties.flat().toReversed();
  for (const person of [
    ...people.filter(({ id }) => id === null),
    ...people.filter(({ id }) => id !== null),
  ]) {
    if (person.row !== null || !person.full) continue;
    for (const at of [inHome(own[person.party] ?? null), withParty(person.party)]) {
      const seat = `${at}\n${person.key}`;
      const left = seats.get(seat) ?? 0;
      if (left === 0) continue;
      seats.set(seat, left - 1);
      plusOnes.add(person);
      break;
    }
  }
  return plusOnes;
}

const inHome = (home: number | null): string => `home ${home}`;
const withParty = (party: number): string => `party ${party}`;

const asksToMove = (person: Person): boolean =>
  person.row !== null &&
  !person.open &&
  person.heard?.place === "move" &&
  person.heard.guestId === person.row.stored.id;

function partyPlaces(
  matching: Matching,
  own: readonly (number | null)[],
): readonly (number | null)[] {
  const staying = new Map<number, Set<number>>();
  for (const person of matching.parties.flat()) {
    if (person.row === null) continue;
    const { home } = person.row;
    if (home !== own[person.party] && asksToMove(person)) continue;
    staying.set(home, (staying.get(home) ?? new Set()).add(person.party));
  }
  const certainAt = matching.parties.map((party) => {
    const counts = new Map<number, number>();
    for (const { row, open } of party) {
      if (row !== null && !open) counts.set(row.home, (counts.get(row.home) ?? 0) + 1);
    }
    return counts;
  });
  const onlyTheirs = (party: number, home: number): boolean => {
    const there = staying.get(home);
    if (!certainAt[party]!.has(home)) return false;
    return there === undefined || (there.size === 1 && there.has(party));
  };

  const places = own.map((home, party) => (home !== null && onlyTheirs(party, home) ? home : null));
  const taken = new Set(places.filter((home) => home !== null));
  for (const [party, counts] of certainAt.entries()) {
    if (places[party] !== null) continue;
    const [best] = [...counts]
      .filter(([home]) => !taken.has(home) && onlyTheirs(party, home))
      .toSorted((a, b) => b[1] - a[1] || a[0] - b[0]);
    if (best === undefined) continue;
    places[party] = best[0];
    taken.add(best[0]);
  }
  return places;
}

function blockersOf(
  matching: Matching,
  person: Person,
  moving: ReadonlySet<Person>,
): readonly string[] {
  const party = matching.parties[person.party]!;
  const homes = new Set(
    party.filter((p) => p !== person && p.row !== null && !p.open).map((p) => p.row!.home),
  );
  const names: string[] = [];
  for (const home of homes) {
    for (const row of matching.homes[home]!) {
      if (names.length === MAX_COMPANIONS) return names;
      const other = row.person;
      if (other !== null && other.party !== person.party && !moving.has(other)) {
        names.push(personName(other));
      }
    }
  }
  return names;
}

/**
 * Work out who each guest of a WithJoy file is in the wedding, and where they
 * go: the plan's "Who is who". `parties` are the file's households as
 * `parseGuestsCsv(…, { withJoy: true })` read them, with the couple's answers.
 *
 * Nobody gets another person's row on a guess. A guest is found by their ID,
 * by a household of the same guests, or beside another who is certain; anything
 * less is a question, read as "the same guest" until it is answered. A guest
 * who is found stays in their household unless the couple moves them, keeps
 * their nickname, order and invitations, and takes their name and ID from the
 * file. A new guest joins their party's guests only where none of another
 * party stays.
 *
 * Settling the same file with the same answers against the wedding it has just
 * made changes nothing.
 */
export function settleGuests(
  parties: readonly DesiredFamily[],
  cire: StoredWedding,
  options: SettleOptions,
): SettledGuests {
  const matching = readMatching(parties, cire);
  matchById(matching);
  matchByAnswer(matching);
  matchSameGuests(matching);
  matchInCompany(matching);

  const byHand = (source: Provenance) => source === "manual" && !options.removeManual;
  const keeps = (row: Row) => row.person !== null || byHand(row.stored.source);
  const seated = (row: Row) => (keeps(row) ? inHome(row.home) : null);
  const plusOnesNow = (homes: readonly (number | null)[]) =>
    findPlusOnes(matching, homes, cire, seated);
  matchByFullName(matching, plusOnesNow(partyHomes(matching)));
  matchByFullName(matching, new Set());
  const own = partyHomes(matching);
  matchFirstNames(matching, own, plusOnesNow(own), (person, row) => person.key === row.key);
  matchTheRest(matching, plusOnesNow(own));
  matchFirstNames(matching, own, plusOnesNow(own), () => true);
  matchTheLast(matching, own, plusOnesNow(own));
  askAgain(matching);
  const identity = [...matching.identity.values()].toSorted((a, b) => a.row - b.row);

  const places = partyPlaces(matching, own);
  const isRegrouped = ({ row, open, party }: Person): boolean =>
    row !== null && !open && row.home !== own[party] && row.home !== places[party];
  const people = matching.parties.flat();
  const regrouped = people.filter(isRegrouped);
  const moving = new Set(regrouped.filter(asksToMove));
  const plusOnes = findPlusOnes(matching, own, cire, (row) =>
    row.person !== null && moving.has(row.person) ? withParty(row.person.party) : seated(row),
  );
  const arrivals = matching.parties.map((party) =>
    party.filter((p) => (p.row === null ? !plusOnes.has(p) : moving.has(p))),
  );
  const stayers = matching.homes.map((home) =>
    home.filter((row) => keeps(row) && !(row.person !== null && moving.has(row.person))),
  );
  const arriving = matching.homes.map((): readonly Person[] => []);
  for (const [party, home] of places.entries()) {
    if (home !== null) arriving[home] = arrivals[party]!;
  }

  const invitations = invitationsOf(cire, options.events);
  const record = (row: Row): DesiredGuest => ownRecord(row, invitations);
  const settled: DesiredFamily[] = [];
  const emptied: string[] = [];
  for (const [at, household] of cire.households.entries()) {
    const home = matching.homes[at]!;
    const stay = stayers[at]!;
    const join = arriving[at]!;
    const leftBehind = home.some((row) => row.person !== null) || home.length === 0;
    if (stay.length + join.length === 0) {
      if (!leftBehind && !byHand(household.source)) continue;
      if (home.length > 0) emptied.push(shown(household.familyName));
    }
    settled.push({
      id: household.id,
      familyName: household.familyName,
      settled: true,
      guests: [...stay.map(record), ...joining(join, stay, record)],
    });
  }
  for (const [party, home] of places.entries()) {
    const join = arrivals[party]!;
    if (home !== null || join.length === 0) continue;
    settled.push({
      familyName: householdName(
        join.map(({ guest }) => ({ first: guest.firstName, last: guest.lastName })),
      ),
      settled: true,
      guests: joining(join, [], record),
    });
  }

  const newcomers = people.filter((p) => p.row === null && !plusOnes.has(p));
  const startsApart = matching.parties.map(
    (party, at) =>
      places[at] === null &&
      arrivals[at]!.every((mate) => mate.row === null) &&
      party.some((mate) => mate.row !== null && !mate.open),
  );
  const names = (of: readonly Person[]) => listed(of.map(personName));
  return {
    families: settled,
    unanswered: identity.filter((q) => q.answer === null).length,
    who: {
      identity,
      regrouped: regrouped.map((person) => {
        const row = person.row!;
        const home = places[person.party] ?? null;
        const joins = [
          ...(home === null ? [] : stayers[home]!.slice(0, MAX_COMPANIONS).map(settledName)),
          ...companions(arrivals[person.party]!, person, personName),
        ].slice(0, MAX_COMPANIONS);
        return {
          row: person.sheetRow,
          about: aboutOf(person, row),
          guest: personName(person),
          with: companions(matching.homes[row.home]!, row, rowName),
          fileWith: companions(matching.parties[person.party]!, person, personName),
          joins,
          inTheWay: joins.length === 0 ? blockersOf(matching, person, moving) : [],
          answer: moving.has(person) ? "move" : "keep",
        };
      }),
      added: cire.guests.some((g) => g.externalId !== null) ? names(newcomers) : listed([]),
      notInvited: listed(
        people.flatMap((person) => {
          const missing = missingInvitations(person, invitations);
          return missing.length === 0 ? [] : [{ guest: personName(person), events: missing }];
        }),
      ),
      leaving: listed(
        matching.homes
          .flat()
          .filter((row) => !keeps(row))
          .map(rowName),
      ),
      apart: names(newcomers.filter((p) => startsApart[p.party])),
      plusOnes: names([...plusOnes]),
      emptied: listed(emptied),
    },
  };
}

function readMatching(parties: readonly DesiredFamily[], cire: StoredWedding): Matching {
  const guestsOf = groupBy(
    cire.guests.filter((guest) => guest.plusOneOf === null),
    (guest) => guest.familyId,
  );
  const homeOf = new Map(cire.guests.map((guest) => [guest.id, guest.familyId]));
  const homes = cire.households.map((household, home) =>
    (guestsOf.get(household.id) ?? []).map((stored): Row =>
      Object.assign(nameParts(stored.firstName, stored.lastName), {
        stored,
        home,
        id: stored.externalId,
        held: false,
        person: null,
      }),
    ),
  );
  return {
    parties: parties.map((party, at) =>
      party.guests.map((guest) => ({
        ...nameParts(guest.firstName, guest.lastName),
        ...answerOf(guest, homeOf),
        guest,
        sheetRow: guest.sheetRow!,
        party: at,
        id: guest.externalId ?? null,
        row: null,
        open: false,
      })),
    ),
    homes,
    shortestAbout: homes
      .flat()
      .reduce((least, row) => Math.min(least, seatOf(row).length), Number.POSITIVE_INFINITY),
    identity: new Map(),
  };
}

function answerOf(
  { answer }: DesiredGuest,
  homeOf: ReadonlyMap<string, string>,
): Pick<Person, "heard" | "declined"> {
  const [guestId = "", familyId = "", ...before] = answer?.about.split(" ") ?? [];
  const home = homeOf.get(guestId);
  const isThere = home === familyId;
  if (answer === undefined || home === undefined || !(isThere || answer.place === "move")) {
    return { heard: null, declined: [] };
  }
  return {
    heard: { guestId, person: answer.person, place: isThere ? answer.place : undefined },
    declined: answer.person === "new" ? [...before, guestId] : before,
  };
}

const settledName = (row: Row): string =>
  row.person === null ? rowName(row) : personName(row.person);

type Invitations = ReadonlyMap<string, readonly { readonly id: string; readonly name: string }[]>;

function invitationsOf(cire: StoredWedding, kept: SettleOptions["events"]): Invitations {
  const ids = new Set(kept.map((event) => event.id));
  const names = new Set(kept.map((event) => normaliseName(event.name)));
  const eventsById = new Map(cire.invitations.map((i) => [i.eventId, i.eventName]));
  const staying = new Map(
    [...eventsById].flatMap(([id, eventName]) => {
      const name = normaliseName(eventName);
      return ids.has(id) || names.has(name) ? [[id, { id, name }] as const] : [];
    }),
  );
  const byGuest = new Map<string, { readonly id: string; readonly name: string }[]>();
  for (const { guestId, eventId } of cire.invitations) {
    const event = staying.get(eventId);
    if (event === undefined) continue;
    const list = byGuest.get(guestId);
    if (list) list.push(event);
    else byGuest.set(guestId, [event]);
  }
  return byGuest;
}

function missingInvitations({ guest, row }: Person, invitations: Invitations): readonly string[] {
  const own = row === null ? undefined : invitations.get(row.stored.id);
  if (own === undefined) return [];
  return guest.eventNames
    .filter((name) => !own.some((event) => event.name === normaliseName(name)))
    .map(shown);
}

function ownRecord(row: Row, invitations: Invitations): DesiredGuest {
  const { stored, person } = row;
  const invited = invitations.get(stored.id);
  const kept: Types.Mutable<DesiredGuest> = {
    ...(person?.guest ?? {
      firstName: stored.firstName,
      lastName: stored.lastName,
      eventNames: [],
    }),
    id: stored.id,
    nickname: stored.nickname,
    sortOrder: stored.sortOrder,
  };
  if (person === null || invited !== undefined) kept.eventIds = (invited ?? []).map((e) => e.id);
  if (row.id !== stored.externalId) kept.externalId = person?.id ?? null;
  return kept;
}

function joining(
  people: readonly Person[],
  stay: readonly Row[],
  record: (row: Row) => DesiredGuest,
): DesiredGuest[] {
  const after = stay.reduce((last, row) => Math.max(last, row.stored.sortOrder), -1) + 1;
  return people.map((person, i) =>
    person.row === null
      ? { ...person.guest, sortOrder: after + i }
      : { ...record(person.row), sortOrder: after + i, moved: true },
  );
}

const oldestFirst = [asc(families.createdAt), asc(sql`${families}.rowid`)];

const guestHouseholds = (weddingId: string) =>
  and(eq(families.weddingId, weddingId), ne(families.kind, "host"));

/**
 * {@link settleGuests} against the wedding as it is stored. The preview and the
 * apply both call it, so the plan the couple saw is the one that is written.
 */
export function settleWithJoy(
  parties: readonly DesiredFamily[],
  weddingId: string,
  options: SettleOptions,
): Effect.Effect<SettledGuests, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [households, people, invitations] = yield* Effect.all(
      [
        dbQuery(() =>
          db
            .select({ id: families.id, familyName: families.familyName, source: families.source })
            .from(families)
            .where(guestHouseholds(weddingId))
            .orderBy(...oldestFirst)
            .all(),
        ),
        dbQuery(() =>
          db
            .select({
              id: guests.id,
              familyId: guests.familyId,
              firstName: guests.firstName,
              lastName: guests.lastName,
              nickname: guests.nickname,
              sortOrder: guests.sortOrder,
              source: guests.source,
              externalId: guests.externalId,
              plusOneOf: guests.plusOneOfGuestId,
            })
            .from(guests)
            .innerJoin(families, eq(families.id, guests.familyId))
            .where(guestHouseholds(weddingId))
            .orderBy(asc(guests.sortOrder), asc(guests.id))
            .all(),
        ),
        dbQuery(() =>
          db
            .select({
              guestId: guestEvents.guestId,
              eventId: guestEvents.eventId,
              eventName: events.name,
            })
            .from(guestEvents)
            .innerJoin(events, eq(events.id, guestEvents.eventId))
            .innerJoin(guests, eq(guests.id, guestEvents.guestId))
            .innerJoin(families, eq(families.id, guests.familyId))
            .where(guestHouseholds(weddingId))
            .all(),
        ),
      ],
      { concurrency: "unbounded" },
    );
    return settleGuests(parties, { households, guests: people, invitations }, options);
  }).pipe(Effect.withSpan("cire.import.settleWithJoy"));
}

type SplitGuest = Pick<StoredGuest, "id" | "familyId" | "firstName" | "lastName">;

interface SameNamed {
  readonly id: string;
  readonly age: number;
  readonly familyName: string;
  readonly rows: readonly (Name & { readonly id: string })[];
}

interface Part {
  readonly members: readonly Name[];
  readonly guests: readonly { readonly guest: DesiredGuest; readonly at: number }[];
  home: SameNamed | null;
}

interface Shared {
  readonly part: Part;
  readonly count: number;
  readonly homes: readonly SameNamed[];
}

function mostShared(
  part: Part,
  heldBy: ReadonlyMap<string, readonly SameNamed[]>,
  holds: (home: SameNamed, holders: readonly SameNamed[]) => boolean,
  named: (name: Name) => Name,
): Shared {
  const shared = new Map<SameNamed, number>();
  const common: (readonly SameNamed[])[] = [];
  for (const token of tokensOf(part.members.map(named))) {
    const holders = heldBy.get(token) ?? [];
    if (holders.length > MAX_HOLDERS) common.push(holders);
    else for (const home of holders) shared.set(home, (shared.get(home) ?? 0) + 1);
  }
  if (shared.size === 0) {
    const [fewest] = common.toSorted((a, b) => a.length - b.length);
    return { part, count: fewest === undefined ? 0 : 1, homes: fewest ?? [] };
  }
  for (const [home, rare] of shared) {
    shared.set(home, rare + common.filter((holders) => holds(home, holders)).length);
  }
  const count = Math.max(0, ...shared.values());
  const homes = [...shared].filter(([, n]) => n === count).map(([home]) => home);
  return { part, count, homes: homes.toSorted((a, b) => a.age - b.age) };
}

function chooseHomes(parts: readonly Part[], homes: readonly SameNamed[]): void {
  const homeOfGuest = new Map(homes.flatMap((home) => home.rows.map((row) => [row.id, home])));
  const taken = new Set<SameNamed>();
  const choose = (part: Part, home: SameNamed | undefined): void => {
    if (home === undefined) return;
    part.home = home;
    taken.add(home);
  };
  for (const part of parts) {
    const counts = new Map<SameNamed, number>();
    for (const { guest } of part.guests) {
      const home = guest.id === undefined ? undefined : homeOfGuest.get(guest.id);
      if (home !== undefined) counts.set(home, (counts.get(home) ?? 0) + 1);
    }
    choose(part, [...counts].toSorted((a, b) => b[1] - a[1])[0]?.[0]);
  }

  const without = () => parts.filter((part) => part.home === null);
  const alike = groupBy(
    homes.filter((home) => !taken.has(home)),
    (home) => signature(home.rows),
  );
  for (const part of without()) choose(part, alike.get(signature(part.members))?.shift());

  const passed = new Map<readonly SameNamed[], number>();
  const firstFree = (among: readonly SameNamed[]): SameNamed | undefined => {
    let at = passed.get(among) ?? 0;
    while (at < among.length && taken.has(among[at]!)) at += 1;
    passed.set(among, at);
    return among[at] ?? among[0];
  };
  const chooseMostShared = (open: readonly SameNamed[], named: (name: Name) => Name): void => {
    const rowsNamed = new Map(open.map((home) => [{ rows: home.rows.map(named) }, home]));
    const heldBy = new Map(
      [...heldByOf([...rowsNamed.keys()])].map(([token, holders]) => [
        token,
        holders.map((holder) => rowsNamed.get(holder)!),
      ]),
    );
    const members = new Map<readonly SameNamed[], ReadonlySet<SameNamed>>();
    const holds = (home: SameNamed, holders: readonly SameNamed[]): boolean => {
      const set = members.get(holders) ?? new Set(holders);
      members.set(holders, set);
      return set.has(home);
    };
    const best = without()
      .map((part) => mostShared(part, heldBy, holds, named))
      .toSorted((a, b) => b.count - a.count);
    for (const { part, homes: tied } of best) choose(part, firstFree(tied));
  };
  chooseMostShared(homes, (name) => name);
  chooseMostShared(
    homes.filter((home) => !taken.has(home)),
    (name) => ({ ...name, key: name.first }),
  );
}

function withRowIds(wanted: readonly DesiredGuest[], home: SameNamed): DesiredGuest[] {
  const left = new Set(home.rows);
  const found: ((typeof home.rows)[number] | undefined)[] = [];
  for (const same of [
    (guest: DesiredGuest, _name: Name) => (row: Name & { id: string }) => row.id === guest.id,
    (_guest: DesiredGuest, name: Name) => (row: Name) => name.full && row.key === name.key,
    (_guest: DesiredGuest, name: Name) => (row: Name) => row.first === name.first,
  ]) {
    for (const [i, guest] of wanted.entries()) {
      if (found[i] !== undefined) continue;
      const matches = same(guest, nameParts(guest.firstName, guest.lastName));
      for (const row of left) {
        if (!matches(row)) continue;
        found[i] = row;
        left.delete(row);
        break;
      }
    }
  }
  return wanted.map((guest, i) => (found[i] === undefined ? guest : { ...guest, id: found[i].id }));
}

function splitFamily(family: DesiredFamily, homes: readonly SameNamed[]): DesiredFamily[] {
  const parts: Part[] = [
    ...groupBy(
      family.guests.map((guest, at) => ({ guest, at })),
      ({ guest }) => guest.sheetHousehold ?? "",
    ).values(),
  ].map((guestsOf) => ({
    guests: guestsOf,
    members: guestsOf.map(({ guest }) => nameParts(guest.firstName, guest.lastName)),
    home: null,
  }));
  chooseHomes(parts, homes);
  const joined = new Map<SameNamed | Part, Part[]>();
  for (const part of parts) {
    const to = part.home ?? part;
    joined.set(to, [...(joined.get(to) ?? []), part]);
  }
  return [...joined.values()].map((together) => {
    const wanted = together
      .flatMap((part) => part.guests)
      .toSorted((a, b) => a.at - b.at)
      .map(({ guest }) => guest);
    const home = together[0]!.home;
    return home === null
      ? { familyName: family.familyName, settled: true, guests: wanted }
      : {
          id: home.id,
          familyName: home.familyName,
          settled: true,
          guests: withRowIds(wanted, home),
        };
  });
}

/**
 * Keep apart the households of one name in a Cire guests sheet, when the
 * wedding has two or more of that name: the parser joins them, since a name is
 * all it has. Each `Family ID` of the sheet goes to the household its `Guest
 * ID`s are in, else to the one that has the same guests, else to the one that
 * shares the most of them, and one that shares none is a new household. Every
 * other household of the sheet is returned as it is.
 */
export function splitSameName(
  parsed: readonly DesiredFamily[],
  weddingId: string,
): Effect.Effect<readonly DesiredFamily[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const stored = yield* dbQuery(() =>
      db
        .select({ id: families.id, familyName: families.familyName })
        .from(families)
        .where(guestHouseholds(weddingId))
        .orderBy(...oldestFirst)
        .all(),
    );
    const inSheet = new Set(parsed.map((family) => normaliseName(family.familyName)));
    const byName = groupBy(stored, (household) => normaliseName(household.familyName));
    const shared = [...byName].filter(([name, alike]) => alike.length > 1 && inSheet.has(name));
    if (shared.length === 0) return parsed;

    const ids = shared.flatMap(([, alike]) => alike.map((household) => household.id));
    const rows: readonly SplitGuest[] = yield* dbQuery(() =>
      db
        .select({
          id: guests.id,
          familyId: guests.familyId,
          firstName: guests.firstName,
          lastName: guests.lastName,
        })
        .from(guests)
        .where(and(inArray(guests.familyId, jsonEachIn(ids)), isNull(guests.plusOneOfGuestId)))
        .orderBy(asc(guests.sortOrder), asc(guests.id))
        .all(),
    );
    const rowsOf = groupBy(rows, (row) => row.familyId);
    const homes = new Map(
      shared.map(([name, alike]) => [
        name,
        alike.map((household, age) => ({
          ...household,
          age,
          rows: (rowsOf.get(household.id) ?? []).map((row) =>
            Object.assign(nameParts(row.firstName, row.lastName), { id: row.id }),
          ),
        })),
      ]),
    );
    return parsed.flatMap((family) => {
      const alike = homes.get(normaliseName(family.familyName));
      return alike === undefined ? [family] : splitFamily(family, alike);
    });
  }).pipe(Effect.withSpan("cire.import.splitSameName"));
}

/** The households of an uploaded guests sheet, worked out for the diff. */
export interface SettledUpload {
  readonly families: readonly DesiredFamily[];
  /** Null for a Cire sheet, whose guests are found by the diff. */
  readonly who: WhoIsWho | null;
  /** How many questions of who a guest is wait for the couple. */
  readonly unanswered: number;
}

/**
 * Read a guests sheet as it is stored and settle it against the wedding. The
 * preview calls it with the sheet it is about to store and the apply with the
 * stored one, so both plan the same change.
 */
export function settleUpload(
  guestsCsv: string,
  weddingId: string,
  options: {
    readonly withJoy: boolean;
    readonly removeManual: boolean;
    readonly events: readonly ParsedEvent[];
  },
): Effect.Effect<SettledUpload, SpreadsheetParseError, DbService> {
  return Effect.gen(function* () {
    const { withJoy, ...settle } = options;
    const parsed = yield* parseGuestsCsv(guestsCsv, options.events, { withJoy });
    if (withJoy) return yield* settleWithJoy(parsed, weddingId, settle);
    return { families: yield* splitSameName(parsed, weddingId), who: null, unanswered: 0 };
  });
}

/** What the log says of an uploaded sheet: its kind, and how many questions
 *  its guests raised and how they were answered. Never a name. */
export function sheetForLog(report: WithJoyReport | null): string {
  if (report === null) return "sheet=cire";
  const said = (answer: "same" | "new" | null) =>
    report.identity.filter((q) => q.answer === answer).length;
  const moved = report.regrouped.filter((q) => q.answer === "move").length;
  return `sheet=withjoy_${report.kind} identitySame=${said("same")} identityNew=${said("new")} identityOpen=${said(null)} kept=${report.regrouped.length - moved} moved=${moved}`;
}
