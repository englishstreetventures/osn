import { createSignal, type Setter } from "solid-js";

import { TIMEFRAME_BUCKETS } from "../../src/lib/checklist-buckets";
import { formatMinor, minorToInput } from "../../src/lib/money";
import { SERVICE_CATEGORIES } from "../../src/lib/service-categories";
import {
  events as seedEvents,
  type Line,
  type Payment,
  seedLines,
  seedPayments,
  seedTasks,
  seedVendors,
  type Task,
  TOTAL,
  type Vendor,
  WEDDING_DAY,
} from "../data";

export type Ev = (typeof seedEvents)[number];

export const [lines, setLines] = createSignal<Line[]>(seedLines);
export const [payments, setPayments] = createSignal<Payment[]>(seedPayments);
export const [vendors, setVendors] = createSignal<Vendor[]>(seedVendors);
export const [tasks, setTasks] = createSignal<Task[]>(seedTasks);
export const [events, setEvents] = createSignal<Ev[]>(seedEvents);
export const [total, setTotal] = createSignal<number>(TOTAL);

const patch =
  <T extends { id: string }>(set: Setter<T[]>) =>
  (id: string, change: Partial<T>) =>
    void set((rows) => rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
export const patchLine = patch<Line>(setLines);
export const patchPayment = patch<Payment>(setPayments);
export const patchVendor = patch<Vendor>(setVendors);
export const patchTask = patch<Task>(setTasks);
export const patchEvent = patch<Ev>(setEvents);
export const fresh = () => `n${Math.random().toString(36).slice(2, 9)}`;

export const money = (minor: number) =>
  formatMinor(minor, "AUD", { wholeUnits: minor % 100 === 0 });

export const moneyInput = (minor: number) => minorToInput(minor, "AUD").replace(/\.00$/, "");

const at = (key: string) => {
  const [y, m, d] = key.slice(0, 10).split("-").map(Number);
  return new Date(y!, m! - 1, d!);
};
export const daysTo = (key: string) => {
  const now = new Date();
  return Math.round(
    (at(key).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
      864e5,
  );
};
const fmt = (o: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat("en-AU", o);
  return (key: string) => f.format(at(key));
};
const short = fmt({ day: "numeric", month: "short" });
export const dayMonth = (key: string) => short(key).replace(" ", "\u00a0");
export const weekday = fmt({ weekday: "long" });
export const dayLong = fmt({ day: "numeric", month: "long" });
export const monthName = fmt({ month: "long" });
export const monthShort = fmt({ month: "short" });
export const monthKey = (key: string) => key.slice(0, 7);
export const when = (key: string) => {
  const n = daysTo(key);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  return dayMonth(key);
};
export const lateBy = (key: string) => {
  const n = -daysTo(key);
  return n === 1 ? "1 day late" : `${n} days late`;
};

const BACK = new Map([
  ["12m", 365],
  ["9m", 274],
  ["6m", 183],
  ["3m", 91],
  ["1m", 30],
  ["2w", 14],
  ["week_of", 6],
  ["day_of", 0],
]);
export const windowStart = (bucket: string) => {
  const d = at(WEDDING_DAY);
  d.setDate(d.getDate() - (BACK.get(bucket) ?? 0));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const bucketLabel = (key: string) =>
  TIMEFRAME_BUCKETS.find((b) => b.key === key)?.label ?? key;

export const priceOf = (l: Line) => l.actualMinor ?? l.quotedMinor ?? l.estimateMinor ?? 0;
export const agreed = (l: Line) => l.actualMinor ?? l.quotedMinor;
export const paymentsOf = (lineId: string) =>
  payments()
    .filter((p) => p.budgetItemId === lineId)
    .toSorted((a, b) => (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9"));
export const paidOn = (lineId: string) =>
  paymentsOf(lineId).reduce((s, p) => s + (p.paidAt ? p.amountMinor : 0), 0);
export const nextPayment = (lineId: string) => paymentsOf(lineId).find((p) => !p.paidAt);
export const dueSoonest = () =>
  payments()
    .filter((p) => !p.paidAt)
    .toSorted((a, b) => (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9"));

export const toBook = () =>
  SERVICE_CATEGORIES.filter(({ key }) => {
    const mine = vendors().filter((v) => v.category === key);
    if (mine.some((v) => v.status === "booked")) return false;
    return mine.length > 0 || lines().some((l) => l.category === key && agreed(l) === null);
  }).length;
export const railVendors = () => {
  const n = toBook();
  return n > 0 ? { shown: `${n} to book`, spoken: `${n} services to book` } : undefined;
};
export const railTasks = () => {
  const n = tasks().filter((t) => t.status === "open" && t.dueAt && daysTo(t.dueAt) <= 14).length;
  return n > 0 ? { shown: `${n} due`, spoken: `${n} tasks due within 14 days` } : undefined;
};
