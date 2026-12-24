import { eventPayload, guestList } from "../tests/test-support/rsvp-guests";
import { boathouse, chapel } from "./scenes";

const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const day = (n: number) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return keyOf(d);
};
const SAT = Array.from({ length: 7 }, (_, i) => 96 + i).find(
  (n) => new Date(`${day(n)}T12:00:00`).getDay() === 6,
)!;
const sydney = (date: string, time: string) => {
  const hour = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Australia/Sydney",
    }).format(new Date(iso));
  const eleven = `${date}T${time}:00+11:00`;
  return hour(eleven) === time ? eleven : `${date}T${time}:00+10:00`;
};
export const WED = "wed_1";
export const WEDDING_DAY = day(SAT);
export const TODAY = day(0);

const people = guestList(118);
const invitedTo = (e: number) => people.filter((_, i) => e === 1 || e === 2 || (i + e) % 3 !== 0);
interface EventDetails {
  venueName: string;
  address: string;
  description: string;
  dressCodeDescription: string;
  dressCodePalette: { name: string; color: string }[];
  gettingThere: string;
  imageUrl: string;
}
const event = (
  id: string,
  name: string,
  sortOrder: number,
  offset: number,
  from: string,
  to: string,
  more: Partial<EventDetails>,
) => ({
  id,
  name,
  slug: id.slice(4),
  sortOrder,
  startAt: sydney(day(SAT + offset), from),
  endAt: to ? sydney(day(SAT + offset), to) : "",
  timezone: "Australia/Sydney",
  venueName: null as string | null,
  address: null as string | null,
  description: "",
  dressCodeDescription: null as string | null,
  dressCodePalette: null as { name: string; color: string }[] | null,
  gettingThere: null as string | null,
  pinterestUrl: null,
  mapsUrl: null as string | null,
  imageUrl: null as string | null,
  imageCrop: null,
  ...more,
});
export const events = [
  event("evt_mehndi", "Mehndi", 0, -2, "16:00", "21:00", {
    venueName: "The Garden House",
    address: "14 Lennox Street, Newtown NSW 2042",
    description: "Henna, chaat and a very loud playlist. Come hungry.",
    dressCodeDescription: "Bright colours, flat shoes",
    dressCodePalette: [
      { name: "Marigold", color: "#d9902f" },
      { name: "Fuchsia", color: "#b23a6b" },
      { name: "Leaf", color: "#5c7d4a" },
    ],
  }),
  event("evt_ceremony", "Ceremony", 1, 0, "15:00", "16:00", {
    venueName: "St Brigid's Chapel",
    address: "135 Coogee Bay Road, Coogee NSW 2034",
    description: "Please be seated by 2:45 pm.",
    dressCodeDescription: "Formal",
    gettingThere: "Buses leave for the boathouse at 4:30 pm.",
    imageUrl: chapel,
  }),
  event("evt_reception", "Reception", 2, 0, "18:00", "23:30", {
    venueName: "Boathouse on the Bay",
    address: "1 Ferry Road, Glebe NSW 2037",
    description: "Dinner, speeches, then dancing on the deck.",
    dressCodeDescription: "Black tie",
    imageUrl: boathouse,
  }),
  event("evt_brunch", "Farewell brunch", 3, 1, "10:30", "", { venueName: "The Garden House" }),
];
const ids = events.map((e) => e.id);
export const rsvps = {
  events: ids.map((id, i) => eventPayload(id, events[i]!.name, invitedTo(i), i)),
};
const guests = people.map((g, n) => ({
  guestId: g.guestId,
  familyId: `fam_${g.familyCode}`,
  publicId: g.familyCode,
  familyName: g.familyName,
  firstName: g.firstName,
  lastName: g.lastName,
  nickname: null,
  events: ids.filter((_, e) => invitedTo(e).includes(g)),
  plusOneAllowed: false,
  plusOneOf: g.plusOneOf,
  email: null,
  emailSource: null,
  emailOptedOut: false,
  emailUnsubscribed: false,
  codeSharedAt: n % 3 ? 17e11 : null,
  firstOpenedAt: n % 4 ? 17e11 : null,
  deactivatedAt: null,
}));
const households = [...new Map(guests.map((g) => [g.familyId, g])).values()].map((g) => ({
  familyId: g.familyId,
  publicId: g.publicId,
  familyName: g.familyName,
  guestCount: guests.filter((x) => x.familyId === g.familyId).length,
  codeSharedAt: g.codeSharedAt,
  firstOpenedAt: g.firstOpenedAt,
  deactivatedAt: null,
}));

export type VendorStatus = "researching" | "contacted" | "quoted" | "booked" | "declined";
export interface Vendor {
  id: string;
  weddingId: string;
  directoryVendorId: string | null;
  name: string;
  category: string;
  status: VendorStatus;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  quotedMinor: number | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}
let order = 0;
export const vendor = (
  id: string,
  name: string,
  category: string,
  status: VendorStatus,
  quotedMinor: number | null,
  contactName: string | null,
  notes: string | null = null,
  listed = false,
): Vendor => ({
  id,
  weddingId: WED,
  directoryVendorId: listed ? `dir_${id}` : null,
  name,
  category,
  status,
  contactName,
  email: `hello@${name.toLowerCase().replace(/[^a-z]/g, "")}.example`,
  phone: "02 5550 0143",
  notes,
  quotedMinor,
  sortOrder: order++,
  createdAt: 1,
  updatedAt: 1,
});
export const seedVendors: Vendor[] = [
  vendor(
    "v1",
    "Boathouse on the Bay",
    "venue",
    "booked",
    1850000,
    "Carmen Diaz",
    "Bump-in from 10 am. No open flames on the deck.",
    true,
  ),
  vendor(
    "v2",
    "Harvest Table Catering",
    "catering",
    "booked",
    2140000,
    "Priyanka Nair",
    "Halal kitchen is separate. Needs the dietary list two weeks out.",
  ),
  vendor("v3", "Saltwater Strings", "music_entertainment", "booked", 165000, "Theo Marsh"),
  vendor(
    "v4",
    "Lantern Photography",
    "photography",
    "quoted",
    540000,
    "Jonah Reid",
    "Ten hours, two photographers. Free on both days.",
    true,
  ),
  vendor(
    "v5",
    "Halide & Co",
    "photography",
    "quoted",
    465000,
    "Wren Castellano",
    "Eight hours, one photographer. Away for the Mehndi.",
  ),
  vendor("v6", "Juno Weddings", "photography", "contacted", null, "Ada Lim", null, true),
  vendor(
    "v7",
    "Bower & Bloom",
    "florals",
    "quoted",
    480000,
    "Imogen Hale",
    "Arch and twelve tables. Wants the table count six weeks before.",
  ),
  vendor(
    "v8",
    "Field Notes Flowers",
    "florals",
    "quoted",
    395000,
    "Sol Whitaker",
    "Seasonal only, so no peonies. Twelve tables, no arch.",
  ),
  vendor("v9", "Sugar & Fold", "cake", "researching", null, "Mel Okafor"),
];

export interface Line {
  id: string;
  weddingId: string;
  category: string;
  name: string;
  estimateMinor: number | null;
  quotedMinor: number | null;
  actualMinor: number | null;
  unitPriceMinor: number | null;
  eventIds: string[] | null;
  headcount: { expected: number; confirmed: number } | null;
  notes: string | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  vendorId: string | null;
}
export const line = (
  id: string,
  category: string,
  name: string,
  estimateMinor: number | null,
  quotedMinor: number | null = null,
  actualMinor: number | null = null,
  vendorId: string | null = null,
): Line => ({
  id,
  weddingId: WED,
  category,
  name,
  estimateMinor,
  quotedMinor,
  actualMinor,
  unitPriceMinor: null,
  eventIds: null,
  headcount: null,
  notes: null,
  sortOrder: order++,
  createdAt: 1,
  updatedAt: 1,
  vendorId,
});
export interface Payment {
  id: string;
  budgetItemId: string;
  label: string;
  amountMinor: number;
  dueAt: string | null;
  paidAt: number | null;
  createdAt: number;
}
export const pay = (
  id: string,
  budgetItemId: string,
  label: string,
  amountMinor: number,
  due: number | null,
  paid = false,
): Payment => ({
  id,
  budgetItemId,
  label,
  amountMinor,
  dueAt: due === null ? null : day(due),
  paidAt: paid ? new Date(`${day(due ?? 0)}T12:00:00`).getTime() : null,
  createdAt: 1,
});
export const TOTAL = 7000000;
export const seedLines: Line[] = [
  line("b1", "venue", "Boathouse hire", 1800000, 1850000, null, "v1"),
  line("b2", "venue", "Chapel fee", 60000, null, 55000),
  line("b3", "catering", "Dinner and canapés", 2000000, 2140000, null, "v2"),
  line("b4", "catering", "Bar", 600000),
  line("b5", "photography", "Photographer", 520000),
  line("b6", "florals", "Arch and tables", 450000),
  line("b7", "music_entertainment", "String quartet", 150000, 165000, null, "v3"),
  line("b8", "cake", "Three tiers, one gluten free", 75000),
  line("b9", "stationery", "Invitations and postage", 65000, null, 61200),
  line("b10", "hair_makeup", "Hair and make-up for five", 140000),
  line("b11", "transport", "Buses, chapel to boathouse", 120000),
  line("b12", "attire", "Suit and alterations", 180000, null, 172000),
  line("b13", "attire", "Dress", 320000, 295000),
];
export const seedPayments: Payment[] = [
  pay("p1", "b1", "Deposit", 400000, -40, true),
  pay("p2", "b1", "Balance", 1450000, 62),
  pay("p3", "b2", "Fee", 55000, -20, true),
  pay("p4", "b3", "Deposit", 500000, -70, true),
  pay("p5", "b3", "Second instalment", 700000, 9),
  pay("p6", "b3", "Balance", 940000, 84),
  pay("p7", "b7", "Deposit", 40000, -3),
  pay("p8", "b7", "Balance", 125000, 70),
  pay("p9", "b9", "Printing", 61200, 12),
  pay("p10", "b12", "Paid in full", 172000, -12, true),
  pay("p11", "b13", "Deposit", 100000, -50, true),
  pay("p12", "b13", "Balance", 195000, 24),
];

export const seats = [
  { hostId: "h_rosa", osnProfileId: "usr_1", handle: "rosa", displayName: "Rosa", role: "owner" },
  {
    hostId: "h_viktor",
    osnProfileId: "usr_2",
    handle: "viktor",
    displayName: "Viktor",
    role: "owner",
  },
  {
    hostId: "h_priya",
    osnProfileId: "usr_3",
    handle: "priya",
    displayName: "Priya",
    role: "editor",
  },
];
export interface Task {
  id: string;
  weddingId: string;
  title: string;
  notes: string | null;
  timeframeBucket: string;
  dueAt: string | null;
  status: "open" | "done";
  sortOrder: number;
  createdAt: number;
  completedAt: number | null;
  assigneeHostIds: string[];
}
const WHO = new Map([
  ["r", "h_rosa"],
  ["v", "h_viktor"],
  ["p", "h_priya"],
]);
export const task = (
  id: string,
  title: string,
  timeframeBucket: string,
  due: number | null,
  who = "",
  notes: string | null = null,
  done = false,
): Task => ({
  id,
  weddingId: WED,
  title,
  notes,
  timeframeBucket,
  dueAt: due === null ? null : day(due),
  status: done ? "done" : "open",
  sortOrder: order++,
  createdAt: 1,
  completedAt: done ? 17e11 : null,
  assigneeHostIds: [...who].map((w) => WHO.get(w)!),
});
export const seedTasks: Task[] = [
  task("t1", "Set the budget", "12m", -200, "rv", null, true),
  task("t2", "Book the venue", "12m", -180, "rv", null, true),
  task("t3", "Book the caterer", "12m", -160, "r", null, true),
  task("t4", "Choose the wedding party", "9m", -120, "rv", null, true),
  task("t5", "Send save-the-dates", "9m", -110, "p", null, true),
  task("t6", "Order the dress", "9m", -90, "r", null, true),
  task(
    "t7",
    "Choose the photographer",
    "9m",
    -6,
    "r",
    "Lantern is free on both days. Halide can't do the Mehndi.",
  ),
  task("t8", "Send the chapel paperwork", "6m", -2, "v"),
  task("t9", "Choose gifts for our parents", "6m", null),
  task("t10", "Book hair and make-up", "6m", 3),
  task("t11", "Post the invitations", "3m", 8, "r"),
  task(
    "t12",
    "Choose the florist",
    "3m",
    14,
    "rv",
    "Bower & Bloom wants the table count six weeks before.",
  ),
  task("t13", "Book buses from the chapel to the boathouse", "3m", 21),
  task("t14", "Taste the cakes at Sugar & Fold", "3m", 26, "rv"),
  task("t15", "Hair and make-up trial", "1m", SAT - 45, "r"),
  task("t16", "Final table plan", "1m", SAT - 32, "v"),
  task("t17", "Give Harvest Table the dietary list", "1m", SAT - 28),
  task("t18", "Collect the suits", "1m", SAT - 21, "v"),
  task("t19", "Final numbers to the caterer", "2w", SAT - 14, "r"),
  task("t20", "Write the place cards", "2w", SAT - 12, "p"),
  task("t21", "Drop the favours at the boathouse", "week_of", SAT - 2, "p"),
  task("t22", "Pack the rings", "day_of", SAT, "v"),
];

const settings = {
  wedding: {
    id: WED,
    slug: "rosa-and-viktor",
    displayName: "Rosa & Viktor",
    weddingMonth: WEDDING_DAY.slice(0, 7),
    guestCountEstimate: 120,
    currency: "AUD",
    budgetTotalMinor: TOTAL,
    rsvpDeadline: null,
    rsvpDeadlineTimezone: null,
  },
};
const customisation = {
  frameId: "classic",
  hero: { title: "Rosa & Viktor", subtitle: "By the water, with everyone we love", imageUrl: null },
  story: {
    eyebrow: "Our story",
    heading: "It began with a missed ferry",
    body: "",
    imageUrl: null,
  },
  heroDisplay: { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } },
  theme: {
    headingFont: null,
    bodyFont: null,
    palettePreset: null,
    palette: { ground: null, card: null, ink: null, gilt: null, bloom: null },
    tones: { hero: null, story: null, details: null, welcome: null },
  },
};
let vendors = seedVendors;
let tasks = seedTasks;
let budget = {
  items: seedLines,
  payments: seedPayments,
  budgetTotalMinor: TOTAL as number | null,
  currency: "AUD",
  events: events.map(({ id, name }) => ({ id, name })),
  rsvpsClosed: false,
  vendorLinks: true,
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const fresh = () => `n${Math.random().toString(36).slice(2, 9)}`;

export async function answer(url: string, init?: RequestInit): Promise<Response> {
  const path = url.split("?")[0]!;
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
  const part = path.split("/").map(decodeURIComponent);
  if (url.includes("/invite?include=faqs")) return json(customisation);
  if (path.includes("/tasks") && method !== "GET") {
    if (path.endsWith("/reorder")) {
      const at = new Map((body.orderedIds as string[]).map((id, i) => [id, i]));
      tasks = tasks.map((t) => ({ ...t, sortOrder: at.get(t.id) ?? t.sortOrder }));
      return json({});
    }
    if (method === "POST") {
      const made = {
        ...task(fresh(), body.title, body.timeframeBucket, null),
        dueAt: body.dueAt ?? null,
      };
      tasks = [...tasks, made];
      return json({ task: made });
    }
    const at = part.indexOf("tasks") + 1;
    const id = part[at]!;
    if (part[at + 1] === "assignees") {
      const seat = part[at + 2]!;
      tasks = tasks.map((t) =>
        t.id === id
          ? {
              ...t,
              assigneeHostIds: [
                ...t.assigneeHostIds.filter((h) => h !== seat),
                ...(method === "PUT" ? [seat] : []),
              ],
            }
          : t,
      );
      return json({ task: tasks.find((t) => t.id === id) });
    }
    if (method === "DELETE") {
      tasks = tasks.filter((t) => t.id !== id);
      return json({});
    }
    tasks = tasks.map((t) => (t.id === id ? { ...t, ...body } : t));
    return json({ task: tasks.find((t) => t.id === id) });
  }
  if (path.includes("/budget/") && method !== "GET") {
    if (path.endsWith("/total")) {
      budget = { ...budget, budgetTotalMinor: body.budgetTotalMinor };
      return json(budget);
    }
    const id = part[part.indexOf("items") + 1];
    if (path.includes("/payments")) {
      const pid = part[part.indexOf("payments") + 1];
      if (method === "POST") {
        const payment = {
          ...pay(fresh(), id!, body.label, body.amountMinor, null),
          dueAt: body.dueAt,
        };
        budget = { ...budget, payments: [...budget.payments, payment] };
        return json({ payment });
      }
      if (method === "DELETE") {
        budget = { ...budget, payments: budget.payments.filter((p) => p.id !== pid) };
        return json({});
      }
      budget = {
        ...budget,
        payments: budget.payments.map((p) =>
          p.id === pid ? { ...p, paidAt: body.paid ? Date.now() : null } : p,
        ),
      };
      return json({ payment: budget.payments.find((p) => p.id === pid) });
    }
    if (method === "POST" && !id) {
      const item = { ...line(fresh(), body.category, body.name, body.estimateMinor ?? null) };
      budget = { ...budget, items: [...budget.items, item] };
      return json({ item });
    }
    if (method === "DELETE") {
      budget = { ...budget, items: budget.items.filter((it) => it.id !== id) };
      return json({});
    }
    budget = {
      ...budget,
      items: budget.items.map((it) => (it.id === id ? { ...it, ...body } : it)),
    };
    return json({ item: budget.items.find((it) => it.id === id) });
  }
  if (path.includes("/vendors") && method !== "GET") {
    const id = part[part.indexOf("vendors") + 1];
    if (method === "POST" && !id) {
      const made = {
        ...vendor(fresh(), body.name, body.category, body.status ?? "researching", null, null),
        ...body,
      };
      vendors = [...vendors, made];
      return json({ vendor: made });
    }
    if (method === "DELETE") {
      vendors = vendors.filter((v) => v.id !== id);
      return json({});
    }
    vendors = vendors.map((v) => (v.id === id ? { ...v, ...body } : v));
    return json({ vendor: vendors.find((v) => v.id === id) });
  }
  if (method === "PUT" && path.includes("/rsvps/")) return json({});
  if (path.endsWith("/rsvps")) return json(rsvps);
  if (path.endsWith("/guests")) return json(guests);
  if (path.endsWith("/events")) return json(events);
  if (path.endsWith("/settings")) return json(settings);
  if (path.endsWith("/households")) return json(households);
  if (path.endsWith("/invite")) return json({ inviteMessage: null });
  if (path.endsWith("/changes/head")) return json({ revision: "rev_1" });
  if (path.endsWith("/tasks")) return json({ tasks, viewerHostId: "h_rosa" });
  if (path.endsWith("/vendors")) return json({ vendors });
  if (path.endsWith("/budget")) return json(budget);
  if (path.endsWith("/hosts")) return json({ hosts: seats });
  return json({});
}
