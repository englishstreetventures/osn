/** The name of the wedding open in the tab, as the wedding list gives it. */
export const WEDDING = "Ama & Jonah";

const household = (
  familyId: string,
  publicId: string,
  familyName: string,
  deactivatedAt: number | null,
) => ({
  familyId,
  publicId,
  familyName,
  codeSharedAt: 1_790_000_000_000,
  firstOpenedAt: null,
  deactivatedAt,
});

const smithsOfPerth = household("fam_1", "SMITH-IVY-QM42", "Smith", null);
const smithsOfHobart = household("fam_2", "SMITH-OAK-ZT77", "Smith", 1_790_500_000_000);
const leesWithNoGuests = household("fam_3", "LEE-ASH-KP08", "Lee", null);

const seat = {
  nickname: null,
  plusOneAllowed: false,
  plusOneOf: null,
  email: null,
  emailSource: null,
  emailOptedOut: false,
  emailUnsubscribed: false,
};

/**
 * The five routes the agent tools read, answered whole, as cire-api gives them:
 * every field, the ones no agent may see included.
 * `agent-tools.contract.test.ts` holds the field names to the API's own row
 * types, so a route that renames one turns that test red.
 *
 * Two households share the name Smith, and the hosts have turned off the
 * invitation of the one with Bo in it. Ada Smith has replied to the ceremony
 * since she was taken off it, so the route's own `noResponse` there is lower
 * than the guests it lists as not replied.
 */
export const EVENTS = [
  { id: "evt_ceremony", name: "Ceremony", slug: "ceremony", description: "Bring a hat" },
  { id: "evt_dinner", name: "Dinner", slug: "dinner", description: "Black tie" },
];

export const GUESTS = [
  {
    ...smithsOfPerth,
    ...seat,
    guestId: "gst_ada",
    firstName: "Ada",
    lastName: "Smith",
    nickname: "Addy",
    events: ["evt_dinner"],
    plusOneAllowed: true,
    email: "ada@example.com",
    emailSource: "guest",
    emailOptedOut: true,
    emailUnsubscribed: true,
  },
  {
    ...smithsOfHobart,
    ...seat,
    guestId: "gst_bo",
    firstName: "Bo",
    lastName: "Smith",
    events: ["evt_ceremony", "evt_dinner"],
  },
  {
    ...smithsOfPerth,
    ...seat,
    guestId: "gst_cy",
    firstName: "Cy",
    lastName: "",
    events: ["evt_dinner", "evt_ceremony"],
    plusOneOf: "gst_ada",
  },
];

/** One row a household, the one that holds no guests yet included. */
export const HOUSEHOLDS = [
  { ...smithsOfPerth, guestCount: 2 },
  { ...smithsOfHobart, guestCount: 1 },
  { ...leesWithNoGuests, guestCount: 0 },
];

const replied = {
  dietary: "",
  dietaryPresets: [] as string[],
  consentSource: "guest",
  statusRecordedByHost: false,
  plusOneOf: null as string | null,
  plusOneOfName: null as string | null,
  submittedBy: null as { guestId: string; firstName: string; viaLink: boolean } | null,
  toldToCaterer: true,
};

const ada = { guestId: "gst_ada", firstName: "Ada", lastName: "Smith" };
const bo = { guestId: "gst_bo", firstName: "Bo", lastName: "Smith" };
const cy = { guestId: "gst_cy", firstName: "Cy", lastName: "" };
const perth = { familyName: "Smith", familyCode: "SMITH-IVY-QM42" };
const hobart = { familyName: "Smith", familyCode: "SMITH-OAK-ZT77" };

export const RSVPS = {
  events: [
    {
      id: "evt_ceremony",
      name: "Ceremony",
      invited: 2,
      attending: 1,
      declined: 0,
      maybe: 0,
      responded: 1,
      noResponse: 1,
      guests: [
        {
          ...replied,
          ...ada,
          ...perth,
          status: "attending",
          dietary: "halal, no nuts",
          dietaryPresets: ["halal"],
          submittedBy: { guestId: "gst_ada", firstName: "Ada", viaLink: true },
        },
      ],
      unresponded: [
        { ...cy, ...perth, plusOneOf: "gst_ada", plusOneOfName: "Ada Smith" },
        { ...bo, ...hobart, plusOneOf: null, plusOneOfName: null },
      ],
    },
    {
      id: "evt_dinner",
      name: "Dinner",
      invited: 3,
      attending: 0,
      declined: 1,
      maybe: 1,
      responded: 2,
      noResponse: 1,
      guests: [
        { ...replied, ...ada, ...perth, status: "maybe", dietary: "vegan" },
        { ...replied, ...bo, ...hobart, status: "declined" },
      ],
      unresponded: [{ ...cy, ...perth, plusOneOf: "gst_ada", plusOneOfName: "Ada Smith" }],
    },
  ],
};

const task = {
  weddingId: "wed_a",
  notes: null as string | null,
  dueAt: null as string | null,
  sortOrder: 0,
  createdAt: 1_790_000_000_000,
  completedAt: null as number | null,
  templateId: null,
  templateItem: null,
  dueSource: "manual",
  assigneeHostIds: [] as string[],
  runAt: null,
  runTimezone: null,
  eventId: null as string | null,
  runOffsetMinutes: null,
  anchored: false,
  eventRemoved: false,
};

export const TASKS = {
  tasks: [
    {
      ...task,
      id: "tsk_1",
      title: "Book the florist",
      notes: "Call Priya, she is allergic to lilies",
      timeframeBucket: "9m",
      dueAt: "2027-01-15",
      status: "open",
      assigneeHostIds: ["hst_1"],
    },
    {
      ...task,
      id: "tsk_2",
      title: "Choose the rings",
      timeframeBucket: "12m",
      status: "done",
      completedAt: 1_791_000_000_000,
    },
  ],
  viewerHostId: "hst_1",
};

/** What each tool answers over the routes above. */
export const EXPECTED = {
  cire_list_guests: {
    wedding: WEDDING,
    households: [
      {
        familyName: "Smith",
        invitationOff: false,
        guests: [
          { firstName: "Ada", lastName: "Smith", events: ["Dinner"] },
          { firstName: "Cy", lastName: "", events: ["Ceremony", "Dinner"] },
        ],
      },
      {
        familyName: "Smith",
        invitationOff: true,
        guests: [{ firstName: "Bo", lastName: "Smith", events: ["Ceremony", "Dinner"] }],
      },
    ],
  },
  cire_list_replies: {
    wedding: WEDDING,
    events: [
      {
        name: "Ceremony",
        invited: 2,
        attending: 1,
        declined: 0,
        maybe: 0,
        noResponse: 2,
        households: [
          {
            familyName: "Smith",
            invitationOff: false,
            guests: [
              { firstName: "Ada", lastName: "Smith", status: "attending" },
              { firstName: "Cy", lastName: "", status: "no_response" },
            ],
          },
          {
            familyName: "Smith",
            invitationOff: true,
            guests: [{ firstName: "Bo", lastName: "Smith", status: "no_response" }],
          },
        ],
      },
      {
        name: "Dinner",
        invited: 3,
        attending: 0,
        declined: 1,
        maybe: 1,
        noResponse: 1,
        households: [
          {
            familyName: "Smith",
            invitationOff: false,
            guests: [
              { firstName: "Ada", lastName: "Smith", status: "maybe" },
              { firstName: "Cy", lastName: "", status: "no_response" },
            ],
          },
          {
            familyName: "Smith",
            invitationOff: true,
            guests: [{ firstName: "Bo", lastName: "Smith", status: "declined" }],
          },
        ],
      },
    ],
  },
  cire_list_tasks: {
    wedding: WEDDING,
    tasks: [
      {
        title: "Book the florist",
        status: "open",
        timeframe: "9 months out",
        dueAt: "2027-01-15",
      },
      { title: "Choose the rings", status: "done", timeframe: "12+ months out", dueAt: null },
    ],
  },
} as const;

/**
 * Values and field names above that no agent may be given: at least one for
 * each withheld kind. It is not every one; a test that compares a whole answer
 * with {@link EXPECTED} catches the rest.
 */
export const WITHHELD = [
  "SMITH-IVY-QM42",
  "SMITH-OAK-ZT77",
  "LEE-ASH-KP08",
  "ada@example.com",
  "Addy",
  "halal",
  "nuts",
  "vegan",
  "lilies",
  "gst_",
  "fam_",
  "evt_",
  "tsk_",
  "hst_",
  "Priya",
  "OptedOut",
  "Unsubscribed",
  "plusOne",
  "dietary",
  "notes",
  "publicId",
  "familyCode",
  "deactivatedAt",
  "1790500000000",
];

const ROUTES: Record<string, unknown> = {
  "/guests": GUESTS,
  "/households": HOUSEHOLDS,
  "/events": EVENTS,
  "/rsvps": RSVPS,
  "/tasks": TASKS,
};

/** The route a request asked for, `/guests` say, or undefined for another. */
export const toolRoute = (url: string): string | undefined =>
  Object.keys(ROUTES).find((route) => url.endsWith(route));

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** Answer one of the five routes with its fixture. */
export const answerFor = (url: string) => json(ROUTES[toolRoute(url)!]);
