import { isoToEpochMilliseconds } from "@shared/temporal/iso";

import { addDays, countedDay, dayText, localDay } from "./days";
import { formatMinor } from "./money";

export type AgendaKind = "event" | "payment" | "task";

export interface AgendaItem {
  /** Stable key `${kind}:${sourceId}` for keyed rendering + navigation. */
  key: string;
  kind: AgendaKind;
  /** Local calendar date this item sits on, `YYYY-MM-DD`. */
  date: string;
  /** Primary label (event name / payment label / task title). */
  label: string;
  /** Trailing detail — formatted amount for payments, else null. */
  detail: string | null;
  /** Source row id (for navigation). */
  sourceId: string;
  /** Date strictly before today. Only payments/tasks can be overdue; past
   *  events are excluded entirely. */
  overdue: boolean;
}

export interface AgendaInput {
  events: { id: string; name: string; startAt: string }[];
  payments: {
    id: string;
    label: string;
    amountMinor: number;
    dueAt: string | null;
    paidAt: number | null;
  }[];
  tasks: { id: string; title: string; dueAt: string | null; status: "open" | "done" }[];
  /** Injected clock, ms epoch. */
  now: number;
  /** Currency for formatting payment amounts. */
  currency: string;
  /** Upcoming items more than this many days ahead are dropped. */
  horizonDays: number;
  /** Max UPCOMING items to keep; overdue items are always kept. */
  limit: number;
}

const KIND_ORDER = { event: 0, payment: 1, task: 2 } satisfies Record<AgendaKind, number>;

const FURTHEST_MOMENT = 8.64e15;

/** Normalise an ISO datetime, a `YYYY-MM-DD` string, or an ms-epoch number to a
 *  local `YYYY-MM-DD` key (or null if unparseable). A bare date string is read
 *  as local midnight (not UTC) so it lands on the organiser's calendar day. */
export function toLocalDateKey(value: string | number): string | null {
  const day = typeof value === "string" ? countedDay(value) : null;
  if (day !== null) return dayText(day);
  const at = typeof value === "string" ? isoToEpochMilliseconds(value) : value;
  return Math.abs(at) <= FURTHEST_MOMENT ? localDay(at) : null;
}

export function buildAgenda(input: AgendaInput): AgendaItem[] {
  const todayKey = localDay(input.now);
  const horizonKey = addDays(todayKey, input.horizonDays);

  const items: AgendaItem[] = [];

  for (const e of input.events) {
    const date = toLocalDateKey(e.startAt);
    if (date == null || date < todayKey) continue;
    items.push({
      key: `event:${e.id}`,
      kind: "event",
      date,
      label: e.name,
      detail: null,
      sourceId: e.id,
      overdue: false,
    });
  }

  for (const p of input.payments) {
    if (p.paidAt != null || p.dueAt == null) continue;
    const date = toLocalDateKey(p.dueAt);
    if (date == null) continue;
    items.push({
      key: `payment:${p.id}`,
      kind: "payment",
      date,
      label: p.label,
      detail: formatMinor(p.amountMinor, input.currency, { wholeUnits: true }),
      sourceId: p.id,
      overdue: date < todayKey,
    });
  }

  for (const t of input.tasks) {
    if (t.status !== "open" || t.dueAt == null) continue;
    const date = toLocalDateKey(t.dueAt);
    if (date == null) continue;
    items.push({
      key: `task:${t.id}`,
      kind: "task",
      date,
      label: t.title,
      detail: null,
      sourceId: t.id,
      overdue: date < todayKey,
    });
  }

  const cmp = (a: AgendaItem, b: AgendaItem): number => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (KIND_ORDER[a.kind] !== KIND_ORDER[b.kind]) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    return a.label < b.label ? -1 : a.label > b.label ? 1 : 0;
  };

  const overdue = items.filter((i) => i.overdue).toSorted(cmp);
  const upcoming = items
    .filter((i) => !i.overdue && i.date <= horizonKey)
    .toSorted(cmp)
    .slice(0, input.limit);

  return [...overdue, ...upcoming];
}

export interface AgendaGroup {
  key: "overdue" | "week" | "later";
  heading: string;
  items: AgendaItem[];
}

/** The agenda in the order it asks for attention: what is late, the seven days
 *  from today, then the rest. A group with nothing in it is left out. */
export function groupAgenda(items: readonly AgendaItem[], now: number): AgendaGroup[] {
  const weekEndKey = addDays(localDay(now), 6);
  const groups: AgendaGroup[] = [
    { key: "overdue", heading: "Overdue", items: items.filter((i) => i.overdue) },
    {
      key: "week",
      heading: "This week",
      items: items.filter((i) => !i.overdue && i.date <= weekEndKey),
    },
    {
      key: "later",
      heading: "Later",
      items: items.filter((i) => !i.overdue && i.date > weekEndKey),
    },
  ];
  return groups.filter((g) => g.items.length > 0);
}
