import { Temporal } from "@shared/temporal";
import { Effect, Data } from "effect";

import { events, eventRsvps, eventSeries, venues, eventLineup } from "./schema";
import type {
  NewEvent,
  NewEventRsvp,
  NewEventSeries,
  NewVenue,
  NewEventLineupSlot,
} from "./schema";
import { DbLive, Db } from "./service";

const U = {
  me: { id: "usr_seed_me", name: "You (seed)" },
  alice: { id: "usr_seed_alice", name: "Alice Chen" },
  bob: { id: "usr_seed_bob", name: "Bob Martinez" },
  charlie: { id: "usr_seed_charlie", name: "Charlie Park" },
  dana: { id: "usr_seed_dana", name: "Dana Rivera" },
  eli: { id: "usr_seed_eli", name: "Eli Nakamura" },
  faye: { id: "usr_seed_faye", name: "Faye Okonkwo" },
  george: { id: "usr_seed_george", name: "George Kim" },
  hana: { id: "usr_seed_hana", name: "Hana Petrov" },
  ivan: { id: "usr_seed_ivan", name: "Ivan Torres" },
  jess: { id: "usr_seed_jess", name: "Jess Albright" },
  kai: { id: "usr_seed_kai", name: "Kai Sørensen" },
  luna: { id: "usr_seed_luna", name: "Luna Vasquez" },
  milo: { id: "usr_seed_milo", name: "Milo Zhang" },
  nina: { id: "usr_seed_nina", name: "Nina Johansson" },
  omar: { id: "usr_seed_omar", name: "Omar Farouk" },
  priya: { id: "usr_seed_priya", name: "Priya Sharma" },
  quinn: { id: "usr_seed_quinn", name: "Quinn O'Brien" },
  rosa: { id: "usr_seed_rosa", name: "Rosa Delgado" },
  sam: { id: "usr_seed_sam", name: "Sam Oduya" },
} as const;

const at = (ms: number): Temporal.Instant => Temporal.Instant.fromEpochMilliseconds(ms);

const atUtcHour = (ms: number, hour: number): Temporal.Instant =>
  at(ms).toZonedDateTimeISO("UTC").withPlainTime({ hour }).toInstant();

class SeedError extends Data.TaggedError("SeedError")<{ cause: unknown }> {}

/**
 * Seed venues. Opaque `ven_*` ids for FK targets; `(orgHandle, handle)`
 * is what the public URL `/venues/:orgHandle/:venueHandle` resolves on.
 * Both venues sit under the same fictional org so the seed exercises
 * the "one collective, two rooms" case.
 */
export function buildSeedVenues(now: Temporal.Instant): NewVenue[] {
  return [
    {
      id: "ven_pf",
      orgHandle: "tpf-collective",
      handle: "the-pickle-factory",
      name: "The Pickle Factory",
      kind: "club",
      description:
        "A 250-cap basement room in Bushwick known for vinyl-only sets, an unforgiving Funktion-One rig, and a Friday residency that has launched more than a few careers.",
      address: "55 Knickerbocker Ave, Bushwick",
      city: "Brooklyn, NY",
      country: "United States",
      latitude: 40.705,
      longitude: -73.93,
      capacity: 250,
      hours: JSON.stringify({
        "1": null,
        "2": null,
        "3": null,
        "4": { open: "22:00", close: "04:00" },
        "5": { open: "22:00", close: "04:00" },
        "6": { open: "22:00", close: "04:00" },
        "7": { open: "22:00", close: "03:00" },
      }),
      heroImageUrl:
        "https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?auto=format&fit=crop&w=1600&q=80",
      websiteUrl: "https://example.com/the-pickle-factory",
      instagramHandle: "thepicklefactory",
      timezone: "America/New_York",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "ven_blueroom",
      orgHandle: "tpf-collective",
      handle: "blue-room",
      name: "Blue Room",
      kind: "bar",
      description:
        "Listening bar serving negronis and Japanese hi-fi. Programming leans ambient, leftfield, and the slower half of the BPM dial.",
      address: "152 Orchard St",
      city: "New York, NY",
      country: "United States",
      latitude: 40.7197,
      longitude: -73.9879,
      capacity: 80,
      hours: JSON.stringify({
        "1": null,
        "2": { open: "18:00", close: "00:00" },
        "3": { open: "18:00", close: "00:00" },
        "4": { open: "18:00", close: "01:00" },
        "5": { open: "18:00", close: "02:00" },
        "6": { open: "18:00", close: "02:00" },
        "7": { open: "16:00", close: "23:00" },
      }),
      heroImageUrl:
        "https://images.unsplash.com/photo-1485872299712-a85ea08c5c4d?auto=format&fit=crop&w=1600&q=80",
      websiteUrl: null,
      instagramHandle: "blueroom.nyc",
      timezone: "America/New_York",
      createdAt: now,
      updatedAt: now,
    },
  ];
}

/**
 * Events programmed at the seed venues. Most rows are pinned to
 * `the-pickle-factory` so the venue page has a populated carousel + a
 * lineup-rich next-night view. Times are deliberately UTC-anchored —
 * the venue's `timezone` field drives display.
 */
export function buildSeedVenueEvents(now: Temporal.Instant): NewEvent[] {
  const ms = now.epochMilliseconds;
  const dMs = (n: number) => ms + n * 86_400_000;

  const clubNight = (
    id: string,
    dayOffset: number,
    title: string,
    extras: Partial<NewEvent> = {},
  ): NewEvent => {
    const start = atUtcHour(dMs(dayOffset), 3);
    const end = at(start.epochMilliseconds + 7 * 3_600_000);
    return {
      id,
      title,
      description: extras.description ?? null,
      location: "Bushwick, Brooklyn",
      venue: "The Pickle Factory",
      venueId: "ven_pf",
      latitude: 40.705,
      longitude: -73.93,
      category: "nightlife",
      startTime: start,
      endTime: end,
      status: dayOffset < 0 ? "finished" : "upcoming",
      imageUrl:
        extras.imageUrl ??
        "https://images.unsplash.com/photo-1571266028243-e1f15bb2d8a4?auto=format&fit=crop&w=1200&q=80",
      priceAmount: extras.priceAmount ?? 1500,
      priceCurrency: extras.priceCurrency ?? "GBP",
      visibility: "public",
      guestListVisibility: "public",
      joinPolicy: "open",
      allowInterested: true,
      commsChannels: '["email"]',
      chatId: null,
      seriesId: null,
      instanceOverride: false,
      createdByProfileId: U.alice.id,
      createdByName: U.alice.name,
      createdByAvatar: null,
      createdAt: now,
      updatedAt: now,
    };
  };

  return [
    clubNight("evt_seed_pf_friday", 2, "Friday Residency: Vinyl Only", {
      description: "The flagship Friday — three residents, vinyl only, no opener. Doors 22:00.",
    }),
    clubNight("evt_seed_pf_saturday", 3, "Late Night Disco", {
      description: "Cosmic, italo, and a few left-turns. Headliner from Berlin.",
      priceAmount: 1800,
    }),
    clubNight("evt_seed_pf_thursday", 1, "Thursday Lab", {
      description: "Experimental + ambient first half, beats after midnight.",
      priceAmount: 1000,
    }),
    clubNight("evt_seed_pf_sunday", 4, "Sunday Closer", {
      description: "Slow-burn Sunday — a long set, then a longer one.",
      priceAmount: 1200,
    }),
    clubNight("evt_seed_pf_lastfriday", -7, "Last Friday's Residency", {
      description: "Past event — keeps the carousel honest about history.",
    }),
  ];
}

/**
 * Lineup slots for the seed Pickle Factory events. Each night is a
 * resident → support → headliner → resident progression so the
 * timeline component renders a representative shape.
 */
export function buildSeedLineup(now: Temporal.Instant): NewEventLineupSlot[] {
  const ms = now.epochMilliseconds;
  const dMs = (n: number) => ms + n * 86_400_000;

  const night = (
    eventId: string,
    dayOffset: number,
    artists: { name: string; role: NewEventLineupSlot["role"] }[],
  ): NewEventLineupSlot[] => {
    const base = atUtcHour(dMs(dayOffset), 3);
    return artists.map((a, i) => {
      const start = at(base.epochMilliseconds + i * 90 * 60_000);
      const end = at(start.epochMilliseconds + 90 * 60_000);
      return {
        id: `lnp_seed_${eventId}_${i + 1}`,
        eventId,
        artistName: a.name,
        role: a.role,
        slotStart: start,
        slotEnd: end,
        orderIndex: i,
        createdAt: now,
      };
    });
  };

  return [
    ...night("evt_seed_pf_friday", 2, [
      { name: "Mara Reso", role: "resident" },
      { name: "Tomu DJ", role: "support" },
      { name: "Anu", role: "headliner" },
      { name: "Mara Reso b2b Anu", role: "resident" },
    ]),
    ...night("evt_seed_pf_saturday", 3, [
      { name: "House of Selecta", role: "resident" },
      { name: "Nala Sinephro (DJ set)", role: "support" },
      { name: "DJ Python", role: "headliner" },
      { name: "House of Selecta", role: "resident" },
    ]),
    ...night("evt_seed_pf_thursday", 1, [
      { name: "Kiani del Valle", role: "opener" },
      { name: "Pessimist", role: "support" },
      { name: "Loraine James", role: "headliner" },
    ]),
    ...night("evt_seed_pf_sunday", 4, [
      { name: "Beatrice Dillon", role: "headliner" },
      { name: "Beatrice Dillon", role: "headliner" },
    ]),
    ...night("evt_seed_pf_lastfriday", -7, [
      { name: "Mara Reso", role: "resident" },
      { name: "Shanti Celeste", role: "headliner" },
    ]),
  ];
}

/**
 * Builds the seed event rows relative to the given `now`.
 * Exported so tests can assert on the data without hitting a real DB.
 */
export function buildSeedEvents(now: Temporal.Instant): NewEvent[] {
  const ms = now.epochMilliseconds;
  const hMs = (n: number) => ms + n * 3_600_000;
  const dMs = (n: number) => ms + n * 86_400_000;
  const h = (n: number) => at(hMs(n));
  const d = (n: number) => at(dMs(n));

  const evt = (
    id: string,
    user: (typeof U)[keyof typeof U],
    overrides: Omit<
      NewEvent,
      "id" | "createdByProfileId" | "createdByName" | "createdByAvatar" | "createdAt" | "updatedAt"
    >,
  ): NewEvent => ({
    id,
    createdByProfileId: user.id,
    createdByName: user.name,
    createdByAvatar: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });

  return [
    evt("evt_seed_finished1", U.alice, {
      title: "Jazz Night at the Cellar",
      description: "An intimate evening of live jazz across three sets.",
      location: "Lower East Side, New York",
      venue: "The Cellar Bar",
      latitude: 40.7195,
      longitude: -73.9875,
      category: "music",
      startTime: d(-3),
      endTime: at(dMs(-3) + 3 * 3_600_000),
      status: "finished",
      priceAmount: 1800,
      priceCurrency: "USD",
    }),
    evt("evt_seed_finished2", U.omar, {
      title: "Vintage Vinyl Swap Meet",
      description: "Bring your crates, swap records, and discover hidden gems.",
      location: "Echo Park, Los Angeles",
      venue: "Stories Books & Cafe",
      latitude: 34.0786,
      longitude: -118.2608,
      category: "music",
      startTime: d(-5),
      endTime: at(dMs(-5) + 4 * 3_600_000),
      status: "finished",
    }),

    evt("evt_seed_ongoing1", U.bob, {
      title: "Farmers Market – Spring Edition",
      description: "Local produce, street food, and live acoustic sets.",
      location: "Brooklyn, New York",
      venue: "Grand Army Plaza",
      latitude: 40.6724,
      longitude: -73.9696,
      category: "food",
      startTime: h(-2),
      endTime: h(4),
      status: "ongoing",
    }),
    evt("evt_seed_ongoing2", U.alice, {
      title: "Open Source Hack Day",
      description: "All-day hacking session. Bring a laptop and a project idea.",
      location: "SOMA, San Francisco",
      venue: "Cloudflare HQ",
      latitude: 37.7786,
      longitude: -122.3908,
      category: "tech",
      startTime: h(-5),
      endTime: h(7),
      status: "ongoing",
    }),
    evt("evt_seed_ongoing3", U.me, {
      title: "Sunset Rooftop Yoga",
      description: "Vinyasa flow with panoramic city views as the sun goes down.",
      location: "Midtown, New York",
      venue: "The High Line Hotel",
      latitude: 40.7473,
      longitude: -74.0027,
      category: "wellness",
      startTime: at(ms - 45 * 60_000),
      endTime: at(ms + 75 * 60_000),
      status: "ongoing",
    }),
    evt("evt_seed_ongoing4", U.dana, {
      title: "Weekend Pottery Studio",
      description: "Drop-in wheel throwing and hand-building. All skill levels.",
      location: "Bushwick, Brooklyn",
      venue: "Clay Space Studio",
      latitude: 40.6944,
      longitude: -73.9213,
      category: "art",
      startTime: h(-3),
      endTime: h(5),
      status: "ongoing",
    }),

    evt("evt_seed_upcoming1", U.me, {
      title: "Bun + Effect.ts Workshop",
      description: "Hands-on workshop covering Bun internals and Effect service patterns.",
      location: "Tech District, San Francisco",
      venue: "Innovation Hub",
      latitude: 37.7836,
      longitude: -122.4034,
      category: "tech",
      startTime: d(2),
      endTime: at(dMs(2) + 3 * 3_600_000),
      status: "upcoming",
      priceAmount: 2500,
      priceCurrency: "USD",
    }),
    evt("evt_seed_upcoming2", U.bob, {
      title: "Community 5K Run",
      description: "A flat, friendly 5K through the park. All paces welcome.",
      location: "Golden Gate Park, San Francisco",
      venue: "Main Meadow",
      latitude: 37.7694,
      longitude: -122.4862,
      category: "fitness",
      startTime: d(5),
      endTime: at(dMs(5) + 2 * 3_600_000),
      status: "upcoming",
    }),
    evt("evt_seed_upcoming3", U.alice, {
      title: "Rooftop Cocktail Mixer",
      description: "Meet founders, designers, and engineers over craft cocktails.",
      location: "Downtown, Los Angeles",
      venue: "Sky Lounge",
      latitude: 34.0522,
      longitude: -118.2437,
      category: "social",
      startTime: d(8),
      endTime: at(dMs(8) + 4 * 3_600_000),
      status: "upcoming",
      priceAmount: 1500,
      priceCurrency: "USD",
    }),
    evt("evt_seed_upcoming4", U.bob, {
      title: "Photography Walk – Street Portraits",
      description: "Guided street photography session with portfolio critique at the end.",
      location: "Williamsburg, Brooklyn",
      venue: "Starts at Bedford Ave L",
      latitude: 40.717,
      longitude: -73.9563,
      category: "art",
      startTime: d(12),
      endTime: at(dMs(12) + 3 * 3_600_000),
      status: "upcoming",
    }),
    evt("evt_seed_upcoming5", U.me, {
      title: "Indie Film Screening: Short Cuts",
      description:
        "Curated selection of short films from emerging directors, followed by a Q\u0026A.",
      location: "SoHo, New York",
      venue: "IFC Center",
      latitude: 40.728,
      longitude: -74.002,
      category: "film",
      startTime: d(18),
      endTime: at(dMs(18) + 2.5 * 3_600_000),
      status: "upcoming",
      priceAmount: 1200,
      priceCurrency: "USD",
    }),
    evt("evt_seed_upcoming6", U.charlie, {
      title: "Board Game Night",
      description: "Bring your favourite game or try one of ours. Pizza provided.",
      location: "East Village, New York",
      venue: "Hex & Co.",
      latitude: 40.7282,
      longitude: -73.9907,
      category: "social",
      startTime: d(3),
      endTime: at(dMs(3) + 4 * 3_600_000),
      status: "upcoming",
    }),
    evt("evt_seed_upcoming7", U.faye, {
      title: "Afrobeats Dance Workshop",
      description: "Learn foundational Afrobeats moves. No experience needed.",
      location: "Harlem, New York",
      venue: "Rhythm House",
      latitude: 40.8116,
      longitude: -73.9465,
      category: "fitness",
      startTime: d(4),
      endTime: at(dMs(4) + 2 * 3_600_000),
      status: "upcoming",
    }),
    evt("evt_seed_upcoming8", U.priya, {
      title: "Startup Pitch Night",
      description: "Five early-stage founders pitch to a panel. Networking drinks after.",
      location: "Mission District, San Francisco",
      venue: "The Vault",
      latitude: 37.7599,
      longitude: -122.4148,
      category: "tech",
      startTime: d(6),
      endTime: at(dMs(6) + 3 * 3_600_000),
      status: "upcoming",
    }),
    evt("evt_seed_upcoming9", U.george, {
      title: "Korean BBQ Cookout",
      description: "Bring your appetite. Galbi, japchae, and cold beer on the rooftop.",
      location: "Koreatown, Los Angeles",
      venue: "Rooftop @ Line Hotel",
      latitude: 34.0611,
      longitude: -118.3009,
      category: "food",
      startTime: d(7),
      endTime: at(dMs(7) + 5 * 3_600_000),
      status: "upcoming",
      priceAmount: 3500,
      priceCurrency: "USD",
    }),
  ];
}

/**
 * Two example series that exercise the recurring-events surfaces end-to-end:
 *
 *  - srs_seed_yoga: WEEKLY, owned by "me", 8 weekly Tuesday 6pm instances
 *    spread across finished/ongoing/upcoming so the Series page has
 *    populated Past and Upcoming tabs out of the box. Instance w3 is
 *    flagged `instanceOverride=true` with a different title; w5 is
 *    `cancelled` to demo that rendering path.
 *  - srs_seed_book_club: MONTHLY, owned by Alice, 6 first-Thursday
 *    instances. First is `finished`, rest `upcoming`, none overridden.
 */
export function buildSeedSeries(now: Temporal.Instant): NewEventSeries[] {
  const dayMs = 86_400_000;
  const yogaStart = atUtcHour(now.epochMilliseconds - 21 * dayMs, 18);
  const bookStart = atUtcHour(now.epochMilliseconds - 30 * dayMs, 19);

  return [
    {
      id: "srs_seed_yoga",
      title: "Sunset Rooftop Yoga — Weekly",
      description: "Vinyasa flow every Tuesday. Drop in any week.",
      location: "Midtown, New York",
      venue: "The High Line Hotel",
      latitude: 40.7473,
      longitude: -74.0027,
      category: "wellness",
      imageUrl: null,
      durationMinutes: 75,
      visibility: "public",
      guestListVisibility: "public",
      joinPolicy: "open",
      allowInterested: true,
      commsChannels: '["email"]',
      rrule: "FREQ=WEEKLY;BYDAY=TU;COUNT=8",
      dtstart: yogaStart,
      until: null,
      materializedThrough: at(yogaStart.epochMilliseconds + 7 * 8 * dayMs),
      timezone: "America/New_York",
      status: "active",
      chatId: null,
      createdByProfileId: U.me.id,
      createdByName: U.me.name,
      createdByAvatar: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "srs_seed_book_club",
      title: "Book Club — First Thursdays",
      description: "Monthly fiction pick. Wine + discussion.",
      location: "Echo Park, Los Angeles",
      venue: "Stories Books & Cafe",
      latitude: 34.0786,
      longitude: -118.2608,
      category: "community",
      imageUrl: null,
      durationMinutes: 120,
      visibility: "public",
      guestListVisibility: "public",
      joinPolicy: "open",
      allowInterested: true,
      commsChannels: '["email"]',
      rrule: "FREQ=MONTHLY;COUNT=6",
      dtstart: bookStart,
      until: null,
      materializedThrough: at(bookStart.epochMilliseconds + 30 * 6 * dayMs),
      timezone: "America/Los_Angeles",
      status: "active",
      chatId: null,
      createdByProfileId: U.alice.id,
      createdByName: U.alice.name,
      createdByAvatar: null,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

/**
 * Materialised instance rows for the seed series. Exported so tests can
 * assert without hitting a real DB, and so the seed script inserts a
 * predictable fixture set.
 */
export function buildSeedSeriesInstances(now: Temporal.Instant): NewEvent[] {
  const dayMs = 86_400_000;
  const yogaStart = atUtcHour(now.epochMilliseconds - 21 * dayMs, 18);
  const bookStart = atUtcHour(now.epochMilliseconds - 30 * dayMs, 19);

  const yogaInstances: NewEvent[] = Array.from({ length: 8 }, (_, i) => {
    const start = at(yogaStart.epochMilliseconds + i * 7 * dayMs);
    const end = at(start.epochMilliseconds + 75 * 60_000);
    const status: NewEvent["status"] =
      i === 4
        ? "cancelled"
        : end.epochMilliseconds < now.epochMilliseconds
          ? "finished"
          : start.epochMilliseconds <= now.epochMilliseconds
            ? "ongoing"
            : "upcoming";
    const override = i === 2;
    return {
      id: `evt_seed_yoga_w${i + 1}`,
      title: override ? "Sunset Rooftop Yoga — Guest Instructor" : "Sunset Rooftop Yoga",
      description: "Vinyasa flow with panoramic city views.",
      location: "Midtown, New York",
      venue: override ? "The High Line Hotel (Studio B)" : "The High Line Hotel",
      latitude: 40.7473,
      longitude: -74.0027,
      category: "wellness",
      startTime: start,
      endTime: end,
      status,
      imageUrl: null,
      visibility: "public",
      guestListVisibility: "public",
      joinPolicy: "open",
      allowInterested: true,
      commsChannels: '["email"]',
      chatId: null,
      seriesId: "srs_seed_yoga",
      instanceOverride: override,
      createdByProfileId: U.me.id,
      createdByName: U.me.name,
      createdByAvatar: null,
      createdAt: now,
      updatedAt: now,
    };
  });

  const bookInstances: NewEvent[] = Array.from({ length: 6 }, (_, i) => {
    const start = bookStart.toZonedDateTimeISO("UTC").add({ months: i }).toInstant();
    const end = at(start.epochMilliseconds + 120 * 60_000);
    const status: NewEvent["status"] =
      end.epochMilliseconds < now.epochMilliseconds ? "finished" : "upcoming";
    return {
      id: `evt_seed_book_m${i + 1}`,
      title: "Book Club",
      description: "Monthly fiction pick.",
      location: "Echo Park, Los Angeles",
      venue: "Stories Books & Cafe",
      latitude: 34.0786,
      longitude: -118.2608,
      category: "community",
      startTime: start,
      endTime: end,
      status,
      imageUrl: null,
      visibility: "public",
      guestListVisibility: "public",
      joinPolicy: "open",
      allowInterested: true,
      commsChannels: '["email"]',
      chatId: null,
      seriesId: "srs_seed_book_club",
      instanceOverride: false,
      createdByProfileId: U.alice.id,
      createdByName: U.alice.name,
      createdByAvatar: null,
      createdAt: now,
      updatedAt: now,
    };
  });

  return [...yogaInstances, ...bookInstances];
}

/**
 * Builds RSVP rows. The social graph matters here:
 *
 * "me" is friends with: alice, bob, charlie, dana, eli, faye, george, hana
 * "me" is NOT friends with: ivan, jess, kai, luna, milo, nina (friends-of-friends)
 * "me" is NOT friends with: omar, priya, quinn, rosa, sam (strangers)
 *
 * So when authenticated as "me", events should show friend-attendance for
 * alice/bob/charlie/dana/eli/faye/george/hana RSVPs. Other RSVPs appear
 * as generic attendee counts but not as "friends going".
 */
export function buildSeedRsvps(): NewEventRsvp[] {
  let i = 0;
  const rsvp = (
    eventId: string,
    profileId: string,
    status: "going" | "maybe" = "going",
  ): NewEventRsvp => ({
    id: `rsvp_seed_${++i}`,
    eventId,
    profileId,
    status,
    createdAt: Temporal.Now.instant(),
  });

  return [
    rsvp("evt_seed_ongoing1", U.me.id),
    rsvp("evt_seed_ongoing1", U.alice.id),
    rsvp("evt_seed_ongoing1", U.charlie.id),
    rsvp("evt_seed_ongoing1", U.dana.id),
    rsvp("evt_seed_ongoing1", U.kai.id),
    rsvp("evt_seed_ongoing1", U.omar.id),

    rsvp("evt_seed_ongoing2", U.me.id),
    rsvp("evt_seed_ongoing2", U.bob.id),
    rsvp("evt_seed_ongoing2", U.eli.id),
    rsvp("evt_seed_ongoing2", U.milo.id),
    rsvp("evt_seed_ongoing2", U.priya.id),

    rsvp("evt_seed_ongoing3", U.me.id),
    rsvp("evt_seed_ongoing3", U.alice.id),
    rsvp("evt_seed_ongoing3", U.dana.id),
    rsvp("evt_seed_ongoing3", U.hana.id),

    rsvp("evt_seed_ongoing4", U.dana.id),
    rsvp("evt_seed_ongoing4", U.faye.id),
    rsvp("evt_seed_ongoing4", U.luna.id),
    rsvp("evt_seed_ongoing4", U.rosa.id),

    rsvp("evt_seed_upcoming1", U.me.id),
    rsvp("evt_seed_upcoming1", U.alice.id),
    rsvp("evt_seed_upcoming1", U.bob.id),
    rsvp("evt_seed_upcoming1", U.eli.id),
    rsvp("evt_seed_upcoming1", U.charlie.id),
    rsvp("evt_seed_upcoming1", U.milo.id),
    rsvp("evt_seed_upcoming1", U.priya.id),
    rsvp("evt_seed_upcoming1", U.sam.id),

    rsvp("evt_seed_upcoming2", U.bob.id),
    rsvp("evt_seed_upcoming2", U.george.id),
    rsvp("evt_seed_upcoming2", U.hana.id),
    rsvp("evt_seed_upcoming2", U.nina.id),
    rsvp("evt_seed_upcoming2", U.quinn.id),
    rsvp("evt_seed_upcoming2", U.me.id, "maybe"),

    rsvp("evt_seed_upcoming3", U.alice.id),
    rsvp("evt_seed_upcoming3", U.dana.id),
    rsvp("evt_seed_upcoming3", U.faye.id),
    rsvp("evt_seed_upcoming3", U.george.id),
    rsvp("evt_seed_upcoming3", U.kai.id),
    rsvp("evt_seed_upcoming3", U.luna.id),
    rsvp("evt_seed_upcoming3", U.me.id),

    rsvp("evt_seed_upcoming4", U.bob.id),
    rsvp("evt_seed_upcoming4", U.hana.id),
    rsvp("evt_seed_upcoming4", U.nina.id),
    rsvp("evt_seed_upcoming4", U.me.id, "maybe"),

    rsvp("evt_seed_upcoming5", U.me.id),
    rsvp("evt_seed_upcoming5", U.alice.id),
    rsvp("evt_seed_upcoming5", U.charlie.id),
    rsvp("evt_seed_upcoming5", U.eli.id, "maybe"),
    rsvp("evt_seed_upcoming5", U.rosa.id),

    rsvp("evt_seed_upcoming6", U.charlie.id),
    rsvp("evt_seed_upcoming6", U.me.id),
    rsvp("evt_seed_upcoming6", U.alice.id),
    rsvp("evt_seed_upcoming6", U.dana.id),
    rsvp("evt_seed_upcoming6", U.eli.id),
    rsvp("evt_seed_upcoming6", U.faye.id),

    rsvp("evt_seed_upcoming7", U.faye.id),
    rsvp("evt_seed_upcoming7", U.george.id),
    rsvp("evt_seed_upcoming7", U.hana.id),
    rsvp("evt_seed_upcoming7", U.sam.id),
    rsvp("evt_seed_upcoming7", U.me.id, "maybe"),

    rsvp("evt_seed_upcoming8", U.priya.id),
    rsvp("evt_seed_upcoming8", U.milo.id),
    rsvp("evt_seed_upcoming8", U.eli.id),
    rsvp("evt_seed_upcoming8", U.nina.id),
    rsvp("evt_seed_upcoming8", U.quinn.id),

    rsvp("evt_seed_upcoming9", U.george.id),
    rsvp("evt_seed_upcoming9", U.me.id),
    rsvp("evt_seed_upcoming9", U.alice.id),
    rsvp("evt_seed_upcoming9", U.bob.id),
    rsvp("evt_seed_upcoming9", U.hana.id),
    rsvp("evt_seed_upcoming9", U.charlie.id),
    rsvp("evt_seed_upcoming9", U.kai.id),
    rsvp("evt_seed_upcoming9", U.omar.id),

    rsvp("evt_seed_yoga_w6", U.me.id),
    rsvp("evt_seed_yoga_w6", U.alice.id),
    rsvp("evt_seed_yoga_w6", U.dana.id),
    rsvp("evt_seed_yoga_w6", U.hana.id),
    rsvp("evt_seed_yoga_w7", U.me.id),
    rsvp("evt_seed_yoga_w7", U.faye.id),
    rsvp("evt_seed_yoga_w8", U.me.id, "maybe"),

    rsvp("evt_seed_book_m2", U.alice.id),
    rsvp("evt_seed_book_m2", U.charlie.id),
    rsvp("evt_seed_book_m2", U.me.id),
    rsvp("evt_seed_book_m3", U.alice.id),
    rsvp("evt_seed_book_m3", U.eli.id),
  ];
}

const seed = Effect.gen(function* () {
  const { db } = yield* Db;
  const now = Temporal.Now.instant();

  yield* Effect.tryPromise({
    try: () => db.insert(venues).values(buildSeedVenues(now)).onConflictDoNothing(),
    catch: (cause) => new SeedError({ cause }),
  });

  yield* Effect.tryPromise({
    try: () => db.insert(eventSeries).values(buildSeedSeries(now)).onConflictDoNothing(),
    catch: (cause) => new SeedError({ cause }),
  });

  const allEvents = [
    ...buildSeedEvents(now),
    ...buildSeedSeriesInstances(now),
    ...buildSeedVenueEvents(now),
  ];
  yield* Effect.tryPromise({
    try: () => db.insert(events).values(allEvents).onConflictDoNothing(),
    catch: (cause) => new SeedError({ cause }),
  });

  yield* Effect.tryPromise({
    try: () => db.insert(eventLineup).values(buildSeedLineup(now)).onConflictDoNothing(),
    catch: (cause) => new SeedError({ cause }),
  });

  yield* Effect.tryPromise({
    try: () => db.insert(eventRsvps).values(buildSeedRsvps()).onConflictDoNothing(),
    catch: (cause) => new SeedError({ cause }),
  });

  // eslint-disable-next-line no-console -- CLI seed script output
  console.log(
    `Seed complete — ${buildSeedVenues(now).length} venues, 2 series, ${allEvents.length} events, ${buildSeedLineup(now).length} lineup slots, ${buildSeedRsvps().length} RSVPs inserted (existing rows skipped).`,
  );
}).pipe(Effect.provide(DbLive));

// eslint-disable-next-line no-console -- CLI seed script error handler
Effect.runPromise(seed).catch(console.error);
