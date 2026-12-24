export type SeedSeatingPlan = {
  readonly id: string;
  readonly eventId: string;
  readonly name: string;
  readonly selected: boolean;
};

export type SeedSeatingTable = {
  readonly id: string;
  readonly planId: string;
  readonly eventId: string;
  readonly name: string;
  readonly capacity: number;
  readonly sortOrder: number;
  readonly kind: "round" | "long";
  readonly seatsA: number | null;
  readonly xCm: number | null;
  readonly yCm: number | null;
};

export type SeedSeatingFeature = {
  readonly id: string;
  readonly planId: string;
  readonly eventId: string;
  readonly kind: "dance" | "stage" | "bar" | "doors";
  readonly name: string;
  readonly xCm: number;
  readonly yCm: number;
  readonly widthCm: number;
  readonly lengthCm: number;
};

export type SeedSeat = {
  readonly tableId: string;
  readonly planId: string;
  readonly eventId: string;
  readonly guestId: string;
};

const RECEPTION = "9f7a2c14-1b3d-4e5f-8a01-000000000004";
const plan = (n: number): string => `spl_c1d2e3f4-0000-4000-8000-${String(n).padStart(12, "0")}`;
const table = (n: number): string => `stb_c1d2e3f4-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ADA = "b0000000-0000-4000-8000-000000000001";
const BO = "b0000000-0000-4000-8000-000000000002";
const ELI = "b0000000-0000-4000-8000-000000000006";

export const seatingPlans = [
  { id: plan(1), eventId: RECEPTION, name: "Plan 1", selected: true },
  { id: plan(2), eventId: RECEPTION, name: "Long table", selected: false },
] as const satisfies readonly SeedSeatingPlan[];

export const seatingTables = [
  {
    id: table(1),
    planId: plan(1),
    eventId: RECEPTION,
    name: "Table 1",
    capacity: 8,
    sortOrder: 0,
    kind: "round",
    seatsA: null,
    xCm: 600,
    yCm: 933,
  },
  {
    id: table(2),
    planId: plan(1),
    eventId: RECEPTION,
    name: "Table 2",
    capacity: 10,
    sortOrder: 1,
    kind: "round",
    seatsA: null,
    xCm: 2200,
    yCm: 933,
  },
  {
    id: table(3),
    planId: plan(2),
    eventId: RECEPTION,
    name: "Long table",
    capacity: 20,
    sortOrder: 0,
    kind: "long",
    seatsA: 10,
    xCm: null,
    yCm: null,
  },
] as const satisfies readonly SeedSeatingTable[];

export const seatingFeatures = [
  {
    id: "sft_c1d2e3f4-0000-4000-8000-000000000001",
    planId: plan(1),
    eventId: RECEPTION,
    kind: "dance",
    name: "Dance floor",
    xCm: 1400,
    yCm: 933,
    widthCm: 600,
    lengthCm: 600,
  },
] as const satisfies readonly SeedSeatingFeature[];

export const seats = [
  { tableId: table(1), planId: plan(1), eventId: RECEPTION, guestId: ADA },
  { tableId: table(1), planId: plan(1), eventId: RECEPTION, guestId: BO },
  { tableId: table(2), planId: plan(1), eventId: RECEPTION, guestId: ELI },
  { tableId: table(3), planId: plan(2), eventId: RECEPTION, guestId: ADA },
  { tableId: table(3), planId: plan(2), eventId: RECEPTION, guestId: BO },
  { tableId: table(3), planId: plan(2), eventId: RECEPTION, guestId: ELI },
] as const satisfies readonly SeedSeat[];
