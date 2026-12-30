export const GUEST_RSVP_CONSENT_VERSION = "2026-12-15";

export const ORGANISER_RSVP_ATTESTATION_VERSION = "organiser-2026-12-15";

export type SeedRsvp = {
  readonly id: string;
  readonly guestId: string;
  readonly eventId: string;
  readonly status: "attending" | "declined" | "maybe";
  readonly dietary: string;
  readonly dietaryPresets: string;
  readonly consentSource: "guest" | "organiser_attested";
  readonly daysAgo: number;
};

const CATHOLIC = "9f7a2c14-1b3d-4e5f-8a01-000000000001";
const HINDU = "9f7a2c14-1b3d-4e5f-8a01-000000000003";
const RECEPTION = "9f7a2c14-1b3d-4e5f-8a01-000000000004";

export const rsvps = [
  {
    id: "c0000000-0000-4000-8000-000000000001",
    guestId: "b0000000-0000-4000-8000-000000000001",
    eventId: CATHOLIC,
    status: "attending",
    dietary: "Strictly gluten free, including sauces.",
    dietaryPresets: "gluten,other",
    consentSource: "guest",
    daysAgo: 21,
  },
  {
    id: "c0000000-0000-4000-8000-000000000002",
    guestId: "b0000000-0000-4000-8000-000000000001",
    eventId: HINDU,
    status: "attending",
    dietary: "",
    dietaryPresets: "",
    consentSource: "guest",
    daysAgo: 21,
  },
  {
    id: "c0000000-0000-4000-8000-000000000003",
    guestId: "b0000000-0000-4000-8000-000000000001",
    eventId: RECEPTION,
    status: "maybe",
    dietary: "",
    dietaryPresets: "",
    consentSource: "guest",
    daysAgo: 21,
  },
  {
    id: "c0000000-0000-4000-8000-000000000004",
    guestId: "b0000000-0000-4000-8000-000000000002",
    eventId: HINDU,
    status: "attending",
    dietary: "",
    dietaryPresets: "vegetarian,egg",
    consentSource: "organiser_attested",
    daysAgo: 14,
  },
  {
    id: "c0000000-0000-4000-8000-000000000005",
    guestId: "b0000000-0000-4000-8000-000000000002",
    eventId: RECEPTION,
    status: "declined",
    dietary: "",
    dietaryPresets: "",
    consentSource: "organiser_attested",
    daysAgo: 14,
  },
  {
    id: "c0000000-0000-4000-8000-000000000006",
    guestId: "b0000000-0000-4000-8000-000000000003",
    eventId: HINDU,
    status: "declined",
    dietary: "",
    dietaryPresets: "",
    consentSource: "guest",
    daysAgo: 9,
  },
  {
    id: "c0000000-0000-4000-8000-000000000007",
    guestId: "b0000000-0000-4000-8000-000000000003",
    eventId: RECEPTION,
    status: "attending",
    dietary: "",
    dietaryPresets: "",
    consentSource: "guest",
    daysAgo: 9,
  },
  {
    id: "c0000000-0000-4000-8000-000000000008",
    guestId: "b0000000-0000-4000-8000-000000000004",
    eventId: HINDU,
    status: "maybe",
    dietary: "",
    dietaryPresets: "",
    consentSource: "guest",
    daysAgo: 3,
  },
  {
    id: "c0000000-0000-4000-8000-000000000009",
    guestId: "b0000000-0000-4000-8000-000000000005",
    eventId: CATHOLIC,
    status: "attending",
    dietary: "Please keep preparation separate.",
    dietaryPresets: "nuts,other",
    consentSource: "guest",
    daysAgo: 6,
  },
  {
    id: "c0000000-0000-4000-8000-000000000010",
    guestId: "b0000000-0000-4000-8000-000000000005",
    eventId: HINDU,
    status: "attending",
    dietary: "",
    dietaryPresets: "",
    consentSource: "guest",
    daysAgo: 6,
  },
] as const satisfies readonly SeedRsvp[];
