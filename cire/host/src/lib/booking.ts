import { toast } from "@shared/toast";

import { apiUrl, type AuthFetch, isAuthExpired, redirectToLogin, weddingPath } from "./api";
import { type BudgetItemRow, landBudget, peekCachedBudget } from "./budget-store";
import { budgetKey, budgetWriter, inTurnOfLines } from "./budget-writes";
import { formatMinor } from "./money";
import { createSharedSignal } from "./shared-signal";
import {
  beginTaskWrite,
  fetchTasks,
  peekCachedTasks,
  rereadTasks,
  setCachedTasks,
  type TaskRow,
} from "./tasks-store";
import { haptic } from "./touch-feedback";
import { mayTakeFocusFrom, offerUndo, settleDelete } from "./undo-delete";
import { serviceOf } from "./vendor-services";
import { inVendorTurn } from "./vendor-turns";
import { vendorKey } from "./vendor-writes";
import { peekCachedVendors, type VendorRow } from "./vendors-store";
import { needsSignIn } from "./wedding-read";

/** What a booking did to the vendor's budget item: made one, took a free one, or changed the quote on theirs. */
export type LineChange = "made" | "linked" | "quoted";

/** The task a booking ticked, or its Undo opened again. */
type BookedTask = Pick<TaskRow, "id" | "title" | "status" | "completedAt" | "dueAt">;

/** An item as a booking answers it: one it made is whole, any other is without its headcount. */
type BookedLine = Pick<BudgetItemRow, "id" | "name" | "quotedMinor"> & Partial<BudgetItemRow>;

/** What a booking changed, as cire-api answers it. It is sent back as it came, to take the booking back. */
export interface BookingReceipt {
  status: string;
  bookedAt: number;
  line: {
    id: string;
    change: LineChange;
    quotedMinor: number | null;
    was: number | null;
    at: number;
  } | null;
  task: { id: string; completedAt: number } | null;
}

/** What cire-api answers a booking. */
export interface Booking {
  /** False when they were booked already. */
  booked: boolean;
  vendor: VendorRow;
  line: { change: LineChange; item: BookedLine } | null;
  task: BookedTask | null;
  undo: BookingReceipt | null;
}

/** What it answers an Undo. `kept` is what stays: it has changed since, or the task is still done for `heldBy`. */
export interface BookingUndone {
  vendor: VendorRow;
  line: { item: BookedLine } | { removed: string } | null;
  task: BookedTask | null;
  kept: ("budget" | "checklist")[];
  /** Another booked vendor of the service. */
  heldBy: string | null;
}

/** The page a vendor is booked from. All of it is used after the page has gone, too. */
export interface BookingPage {
  weddingId: string;
  authFetch: AuthFetch;
  /** The wedding's currency, `null` until it is read. */
  currency: () => string | null;
  /** Put the vendor the server answered into the list, under any status chosen since. */
  landVendor: (vendor: VendorRow) => void;
  /** Read the vendors again. Settles once they are here, or could not be read. */
  rereadVendors: () => Promise<void>;
}

interface Out {
  overtaken: boolean;
}

const [out, setOut] = createSharedSignal<ReadonlyMap<string, Out>>(new Map());

/** A booking of the vendor has not been answered, whichever view asked for it. Reactive. */
export const isBooking = (vendorId: string): boolean => out().has(vendorId);

const offers = new Map<string, string>();

/**
 * This page is writing to the vendor again. The Undo of their booking goes, and
 * one still out will offer none: its receipt is for the vendor as the booking
 * left them. Call it with every write to a vendor.
 */
export function overtakeBooking(vendorId: string): void {
  const booking = out().get(vendorId);
  if (booking) booking.overtaken = true;
  const toastId = offers.get(vendorId);
  offers.delete(vendorId);
  if (toastId !== undefined) toast.dismiss(toastId);
}

/** What a booking did, in the words of its toast. */
export function saidOfBooking(
  { booked, vendor, line, task }: Booking,
  currency: string | null,
): string {
  if (!booked) return `${vendor.name} is already booked.`;
  const at = (minor: number | null, before: string) =>
    minor === null || currency === null
      ? ""
      : `${before}${formatMinor(minor, currency, { wholeUnits: "exact" })}`;
  const did = [
    line?.change === "made" && `Added to your budget${at(line.item.quotedMinor, " at ")}`,
    line?.change === "linked" &&
      `“${line.item.name}” in your budget is now theirs${at(line.item.quotedMinor, ", at ")}`,
    line?.change === "quoted" &&
      `“${line.item.name}” in your budget is now ${at(line.item.quotedMinor, "") || "at their quote"}`,
    line === null &&
      vendor.quotedMinor === null &&
      "They have no quote yet, so nothing was added to your budget",
    task && (line ? `ticked “${task.title}”` : `Ticked “${task.title}”`),
  ].filter((part) => typeof part === "string");
  const [first, second] = did;
  if (first === undefined) return `Booked ${vendor.name}.`;
  if (second === undefined) return `Booked ${vendor.name}. ${first}.`;
  return line
    ? `Booked ${vendor.name}. ${first}, and ${second}.`
    : `Booked ${vendor.name}. ${first}. ${second}.`;
}

function saidOfUndo({ vendor, kept, heldBy }: BookingUndone): string {
  return [
    `${vendor.name} is no longer booked.`,
    kept.includes("budget") && "Their budget item stays, since it has changed.",
    kept.includes("checklist") &&
      `The task stays ticked, since ${heldBy === null ? "it has changed" : `${heldBy} is booked`}.`,
  ]
    .filter((part) => part !== false)
    .join(" ");
}

const NO_ANSWER = 0;

type Answer<T> =
  | { ok: true; answer: T }
  | { ok: false; status: number; error?: string }
  | { ok: false; status: "signed_out" };

async function post<T>(
  { weddingId, authFetch }: BookingPage,
  vendorId: string,
  act: "book" | "unbook",
  body: { quotedMinor: number | null } | BookingReceipt,
): Promise<Answer<T>> {
  const url = apiUrl(weddingPath(weddingId, `/vendors/${encodeURIComponent(vendorId)}/${act}`));
  const written = beginTaskWrite(weddingId);
  try {
    const res = await authFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === 401) return { ok: false, status: "signed_out" };
    if (res.ok) return { ok: true, answer: (await res.json()) as T };
    const { error } = ((await res.json().catch(() => null)) ?? {}) as { error?: string };
    return { ok: false, status: res.status, error };
  } catch (err) {
    return isAuthExpired(err)
      ? { ok: false, status: "signed_out" }
      : { ok: false, status: NO_ANSWER };
  } finally {
    written();
  }
}

const signInAgain = (err: unknown) => {
  if (needsSignIn(err)) redirectToLogin();
};

function rereadChecklist({ weddingId, authFetch }: BookingPage): void {
  if (peekCachedTasks(weddingId) === null) return;
  rereadTasks(weddingId, () => fetchTasks(weddingId, authFetch)).catch(signInAgain);
}

const rereadBudget = ({ weddingId, authFetch }: BookingPage): void =>
  budgetWriter(weddingId, authFetch).reread();

function rereadAll(page: BookingPage): Promise<void> {
  rereadBudget(page);
  rereadChecklist(page);
  return page.rereadVendors();
}

function landLine(page: BookingPage, item: BookedLine): void {
  const { weddingId } = page;
  const held = peekCachedBudget(weddingId)?.items.some((it) => it.id === item.id);
  const whole = "headcount" in item;
  if (!held && !whole) return rereadBudget(page);
  landBudget(
    weddingId,
    (s) => ({
      ...s,
      items: held
        ? s.items.map((it) => (it.id === item.id ? { ...it, ...item } : it))
        : [...s.items, item as BudgetItemRow],
    }),
    () => rereadBudget(page),
  );
}

function showsAsBooked({ weddingId }: BookingPage, { booked, vendor }: Booking): boolean {
  const lines = (peekCachedBudget(weddingId)?.items ?? []).filter(
    ({ vendorId }) => vendorId === vendor.id,
  );
  const [line] = lines;
  if (!booked || line === undefined) return false;
  return lines.length > 1 || [null, line.quotedMinor].includes(vendor.quotedMinor);
}

function landTask({ weddingId }: BookingPage, task: BookedTask): void {
  const rows = peekCachedTasks(weddingId);
  const held = rows?.find(({ id }) => id === task.id);
  if (!rows || !held) return;
  const landed = { ...held, ...task };
  setCachedTasks(
    weddingId,
    rows.map((row) => (row === held ? landed : row)),
  );
}

function linesAround({ weddingId }: BookingPage, vendor: VendorRow): string[] {
  const service = serviceOf(vendor.category);
  return (peekCachedBudget(weddingId)?.items ?? [])
    .filter((item) => item.vendorId === vendor.id || serviceOf(item.category) === service)
    .map(({ id }) => id);
}

async function settleDeletesRound(page: BookingPage, vendor: VendorRow): Promise<void> {
  const { weddingId } = page;
  const service = serviceOf(vendor.category);
  const others = (peekCachedVendors(weddingId) ?? []).filter(
    ({ id, category }) => id !== vendor.id && serviceOf(category) === service,
  );
  await Promise.all(
    [...linesAround(page, vendor).map(budgetKey), ...others.map(({ id }) => vendorKey(id))].map(
      settleDelete,
    ),
  );
}

const gone = (name: string) => `${name} is no longer in My vendors.`;

const refuse = (words: string) => {
  haptic("reject");
  toast.error(words);
};

async function whyNotBooked(
  page: BookingPage,
  vendor: VendorRow,
  { status, error }: { status: number; error?: string },
): Promise<string> {
  const { name } = vendor;
  const reread = rereadAll(page);
  if (status === NO_ANSWER || status >= 500)
    return `We can't tell if ${name} was booked. Check here, your budget and your checklist.`;
  if (error === "vendor_not_found") return gone(name);
  if (error !== "booking_changed")
    return `Couldn't book ${name}. Nothing changed in your vendors, budget or checklist.`;
  await reread;
  const now = peekCachedVendors(page.weddingId)?.find(({ id }) => id === vendor.id);
  const currency = page.currency();
  return now && now.quotedMinor !== null && now.quotedMinor !== vendor.quotedMinor && currency
    ? `${name}'s quote is now ${formatMinor(now.quotedMinor, currency, { wholeUnits: "exact" })}, so nothing was booked. Check it, then press Book again.`
    : `${name} or your budget has just changed, so nothing was booked. Check them, then press Book again.`;
}

function whyNotUndone(name: string, { status, error }: { status: number; error?: string }): string {
  if (status === NO_ANSWER || status >= 500)
    return "We can't tell if that was undone. Check here, your budget and your checklist.";
  if (error === "vendor_not_found") return gone(name);
  return error === "booking_changed"
    ? `${name} has changed since, so nothing was undone.`
    : `Couldn't undo that. ${name} is still booked, with your budget and checklist as they were.`;
}

const nameButton = (vendorId: string) =>
  document.querySelector<HTMLElement>(`[data-pick="${CSS.escape(vendorId)}"]`);

async function takeBack(
  page: BookingPage,
  { vendor }: Booking,
  receipt: BookingReceipt,
): Promise<void> {
  haptic("commit");
  const result = await inVendorTurn(vendor.id, () =>
    inTurnOfLines(receipt.line ? [receipt.line.id] : [], () =>
      post<BookingUndone>(page, vendor.id, "unbook", receipt),
    ),
  );
  if (!result.ok) {
    if (result.status === "signed_out") return redirectToLogin();
    void rereadAll(page);
    return refuse(whyNotUndone(vendor.name, result));
  }
  const { answer } = result;
  const { line, task, kept } = answer;
  if (line && "removed" in line)
    landBudget(
      page.weddingId,
      (s) => ({
        ...s,
        items: s.items.filter((it) => it.id !== line.removed),
        payments: s.payments.filter((p) => p.budgetItemId !== line.removed),
      }),
      () => rereadBudget(page),
    );
  else if (line) landLine(page, line.item);
  else if (receipt.line) rereadBudget(page);
  if (task) landTask(page, task);
  if (kept.includes("checklist")) rereadChecklist(page);
  page.landVendor(answer.vendor);
  toast.success(saidOfUndo(answer));
}

function offerTakeBack(page: BookingPage, booking: Booking, takesFocus: boolean): void {
  const { vendor, undo } = booking;
  if (undo === null) return;
  let taken = false;
  const toastId = offerUndo({
    message: saidOfBooking(booking, page.currency()),
    undoName: `Undo booking ${vendor.name}`,
    takesFocus,
    onUndo: () => {
      if (taken) return;
      taken = true;
      if (offers.get(vendor.id) === toastId) offers.delete(vendor.id);
      if (mayTakeFocusFrom(toastId)) nameButton(vendor.id)?.focus({ preventScroll: true });
      void takeBack(page, booking, undo);
    },
  });
  offers.set(vendor.id, toastId);
}

/**
 * Book a vendor. One request writes their status, their budget item and the
 * checklist task about their service, and the answer goes into all three caches
 * at once. It says what changed in a toast whose Undo reverses all of it.
 *
 * It goes at the quote `vendor` shows, in the vendor's turn and in that of each
 * budget item it may change, once a delete that would change the answer has been
 * seen through. A second call while one is out does nothing. `click` is the
 * press on Book: from a keyboard it moves focus to Undo, unless focus has been
 * taken elsewhere meanwhile.
 */
export async function bookVendor(
  page: BookingPage,
  vendor: VendorRow,
  click?: MouseEvent,
): Promise<void> {
  const before = out().get(vendor.id);
  if (before && !before.overtaken) return;
  overtakeBooking(vendor.id);
  const mine: Out = { overtaken: false };
  setOut((all) => new Map(all).set(vendor.id, mine));
  haptic("commit");
  const pressed = click?.currentTarget;
  const result = await inVendorTurn(vendor.id, async () => {
    await settleDeletesRound(page, vendor);
    return inTurnOfLines(linesAround(page, vendor), () =>
      post<Booking>(page, vendor.id, "book", { quotedMinor: vendor.quotedMinor }),
    );
  });
  const active = document.activeElement;
  const takesFocus =
    click?.detail === 0 && (active === null || active === document.body || active === pressed);
  const answered = () => {
    if (out().get(vendor.id) === mine)
      setOut((all) => new Map([...all].filter(([id]) => id !== vendor.id)));
  };
  if (!result.ok) {
    if (result.status === "signed_out") {
      answered();
      return redirectToLogin();
    }
    const words = await whyNotBooked(page, vendor, result);
    answered();
    return refuse(words);
  }
  const booking = result.answer;
  if (booking.line) landLine(page, booking.line.item);
  else if (!showsAsBooked(page, booking)) rereadBudget(page);
  if (booking.task) landTask(page, booking.task);
  if (!booking.booked) rereadChecklist(page);
  page.landVendor(booking.vendor);
  answered();
  if (booking.booked && !mine.overtaken) offerTakeBack(page, booking, takesFocus);
  else toast(saidOfBooking(booking, page.currency()));
}

/** Test-only: forget every booking that is out, and every Undo that is up. */
export function __resetBookings(): void {
  setOut(new Map<string, Out>());
  offers.clear();
}
