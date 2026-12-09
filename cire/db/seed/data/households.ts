import { events } from "./events";
import { guests as canonicalFamilies, type SeedFamily, type SeedGuest } from "./guests";
import type { SeedRsvp } from "./rsvps";

const SEED = 0x0c1_7e5;

const HOUSEHOLD_COUNT = 195;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d_2b_79_f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const rng = mulberry32(SEED);

function pick<T>(list: readonly T[]): T {
  return list[Math.floor(rng() * list.length)]!;
}

function intBetween(min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function weighted<T>(entries: readonly (readonly [T, number])[]): T {
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let roll = rng() * total;
  for (const [value, w] of entries) {
    roll -= w;
    if (roll <= 0) return value;
  }
  return entries[entries.length - 1]![0];
}

const FIRST_NAMES = [
  "Aarav",
  "Adam",
  "Aisha",
  "Alice",
  "Amara",
  "Ananya",
  "Andrew",
  "Anita",
  "Arjun",
  "Beatrix",
  "Ben",
  "Cassie",
  "Charlotte",
  "Chloe",
  "Daniel",
  "Deepa",
  "Divya",
  "Eleanor",
  "Elias",
  "Emma",
  "Farah",
  "Felix",
  "Fiona",
  "Gabriel",
  "Georgia",
  "Grace",
  "Hannah",
  "Harold",
  "Hugo",
  "Imogen",
  "Isabel",
  "Ishaan",
  "Jacob",
  "Jasmine",
  "Joseph",
  "Julia",
  "Kavya",
  "Kiran",
  "Laila",
  "Leo",
  "Lucas",
  "Maeve",
  "Marco",
  "Maya",
  "Meera",
  "Nadia",
  "Nathan",
  "Neha",
  "Nikhil",
  "Oliver",
  "Olivia",
  "Omar",
  "Patrick",
  "Priya",
  "Rachel",
  "Rahul",
  "Ravi",
  "Rosa",
  "Ruby",
  "Samir",
  "Sarah",
  "Simon",
  "Sofia",
  "Tara",
  "Theo",
  "Thomas",
  "Uma",
  "Vikram",
  "Vivian",
  "Wren",
  "Yusuf",
  "Zara",
] as const;

const SURNAMES = [
  "Abbott",
  "Ahuja",
  "Aleman",
  "Bhandari",
  "Blackwood",
  "Bose",
  "Caldwell",
  "Chandra",
  "Chatterjee",
  "Conway",
  "Dalgleish",
  "Desai",
  "Doyle",
  "Duggan",
  "Ellery",
  "Fairbanks",
  "Ferreira",
  "Gallagher",
  "Ghosh",
  "Grimshaw",
  "Halloran",
  "Hartley",
  "Iyer",
  "Jayaram",
  "Kapadia",
  "Keating",
  "Khatri",
  "Lachlan",
  "Lombardi",
  "Mahajan",
  "Mansfield",
  "Menon",
  "Mistry",
  "Moriarty",
  "Nadkarni",
  "Nolan",
  "Oakley",
  "Pemberton",
  "Pillai",
  "Prescott",
  "Quinlan",
  "Raghavan",
  "Ranganathan",
  "Redmond",
  "Sandoval",
  "Sattler",
  "Sengupta",
  "Shackleton",
  "Sinclair",
  "Sridhar",
  "Stanhope",
  "Tandon",
  "Thackeray",
  "Trivedi",
  "Ulster",
  "Vasquez",
  "Venkatesh",
  "Wadsworth",
  "Whitlock",
  "Yardley",
] as const;

const CODE_WORDS = [
  "AMBER",
  "ANCHOR",
  "ASPEN",
  "BEACON",
  "BIRCH",
  "BLOSSOM",
  "BRIGHT",
  "CANDLE",
  "CEDAR",
  "CLOVER",
  "COMET",
  "CORAL",
  "DAISY",
  "DAWN",
  "DELTA",
  "EMBER",
  "FABLE",
  "FEATHER",
  "FERN",
  "GARLAND",
  "HALO",
  "HARBOUR",
  "HAZEL",
  "INDIGO",
  "IVORY",
  "JASPER",
  "JUNIPER",
  "KESTREL",
  "LANTERN",
  "LAUREL",
  "LINDEN",
  "MARBLE",
  "MEADOW",
  "NECTAR",
  "OPAL",
  "ORCHARD",
  "PEBBLE",
  "QUILL",
  "RIBBON",
  "SAFFRON",
  "TANSY",
  "THISTLE",
  "VELVET",
  "WILLOW",
] as const;

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const DIETARY_ANSWERS: readonly (readonly [presets: string, dietary: string])[] = [
  ["vegetarian", ""],
  ["vegetarian,other", "No onion or garlic."],
  ["vegan", ""],
  ["gluten", ""],
  ["gluten,other", "Coeliac — needs a separately prepared plate."],
  ["no_pork", ""],
  ["halal", ""],
  ["nuts,other", "Airborne is fine, contact is not."],
  ["shellfish", ""],
  ["dairy", ""],
  ["dairy,other", "Lactose intolerant — a little butter is fine."],
  ["pescatarian", ""],
  ["other", "Low salt, on doctor's orders."],
  ["no_alcohol", ""],
  ["other", "Two toddler meals if that is possible."],
] as const;

const INVITE_PATTERNS: readonly (readonly [readonly (keyof typeof events)[], number])[] = [
  [["catholic", "kitchen-tea", "mehendi", "hindu", "reception"], 10],
  [["catholic", "hindu", "reception"], 22],
  [["hindu", "reception"], 28],
  [["mehendi", "hindu", "reception"], 8],
  [["catholic", "hindu"], 10],
  [["reception"], 12],
  [["hindu"], 10],
];

const HOUSEHOLD_SIZES: readonly (readonly [number, number])[] = [
  [1, 22],
  [2, 30],
  [3, 20],
  [4, 16],
  [5, 8],
  [6, 4],
];

const REPLY_RATE = 0.14;
const ORGANISER_ATTESTED_RATE = 0.05;
const DIETARY_RATE = 0.25;

const STATUSES: readonly (readonly [SeedRsvp["status"], number])[] = [
  ["attending", 80],
  ["declined", 12],
  ["maybe", 8],
];

function synthId(prefix: string, n: number): string {
  return `${prefix}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

const usedCodes = new Set<string>(canonicalFamilies.map((f) => f.publicId));

function mintCode(surname: string): string {
  for (;;) {
    const word = pick(CODE_WORDS);
    let hash = "";
    for (let i = 0; i < 10; i++) hash += CROCKFORD[Math.floor(rng() * CROCKFORD.length)];
    const code = `${surname.toUpperCase()}-${word}-${hash.slice(0, 5)}-${hash.slice(5)}`;
    if (!usedCodes.has(code)) {
      usedCodes.add(code);
      return code;
    }
  }
}

const families: SeedFamily[] = [];
const replies: SeedRsvp[] = [];

let guestCounter = 0;
let rsvpCounter = 0;

for (let familyIndex = 1; familyIndex <= HOUSEHOLD_COUNT; familyIndex++) {
  const surname = pick(SURNAMES);
  const pattern = weighted(INVITE_PATTERNS);
  const householdEvents = pattern.map((slug) => events[slug].id);

  const size = weighted(HOUSEHOLD_SIZES);

  const hasReplied = rng() < REPLY_RATE;
  const consentSource: SeedRsvp["consentSource"] =
    rng() < ORGANISER_ATTESTED_RATE ? "organiser_attested" : "guest";
  const repliedDaysAgo = intBetween(1, 45);

  const householdGuests: SeedGuest[] = [];

  for (let i = 0; i < size; i++) {
    guestCounter++;
    const guestId = synthId("b1000000", guestCounter);

    const guestEvents =
      householdEvents.length > 1 && rng() < 0.12 ? householdEvents.slice(0, -1) : householdEvents;

    householdGuests.push({
      id: guestId,
      firstName: pick(FIRST_NAMES),
      lastName: surname,
      events: guestEvents,
    });

    if (!hasReplied) continue;

    for (const eventId of guestEvents) {
      const status = weighted(STATUSES);
      const answer =
        status === "attending" && rng() < DIETARY_RATE ? pick(DIETARY_ANSWERS) : ["", ""];
      const [dietaryPresets, dietary] = answer;
      rsvpCounter++;
      replies.push({
        id: synthId("c1000000", rsvpCounter),
        guestId,
        eventId,
        status,
        dietary,
        dietaryPresets,
        consentSource,
        daysAgo: repliedDaysAgo,
      });
    }
  }

  families.push({
    id: synthId("a1000000", familyIndex),
    publicId: mintCode(surname),
    familyName: surname,
    guests: householdGuests,
  });
}

/** ~195 invented households, in generation order. */
export const syntheticFamilies: readonly SeedFamily[] = families;

/** Their replies. Households that have not replied contribute no rows at all. */
export const syntheticRsvps: readonly SeedRsvp[] = replies;
