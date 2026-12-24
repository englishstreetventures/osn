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

/** Normalise an ISO datetime, a `YYYY-MM-DD` string, or an ms-epoch number to a
 *  local `YYYY-MM-DD` key (or null if unparseable). A bare date string is read
 *  as local midnight (not UTC) so it lands on the organiser's calendar day. */
export function toLocalDateKey(value: string | number): string | null {
  let d: Date;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    d = new Date(value);
  } else {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
  }
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const da = String(d.getDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

export function buildAgenda(input: AgendaInput): AgendaItem[] {
  const todayKey = toLocalDateKey(input.now)!;
  const nowDate = new Date(input.now);
  const horizonDate = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate() + input.horizonDays,
  );
  const horizonKey = toLocalDateKey(horizonDate.getTime())!;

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
  const today = new Date(now);
  const weekEnd = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 6);
  const weekEndKey = toLocalDateKey(weekEnd.getTime())!;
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
