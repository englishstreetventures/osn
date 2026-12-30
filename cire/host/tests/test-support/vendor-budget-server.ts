import type {
  BudgetExtra,
  BudgetItemRow,
  BudgetSnapshot,
  PaymentRow,
} from "../../src/lib/budget-store";
import type { EnquiryListItem } from "../../src/lib/enquiries-store";
import type { TaskRow } from "../../src/lib/tasks-store";
import type { VendorRow } from "../../src/lib/vendors-store";

export const WEDDING = "wed_1";

/** A budget that has been read and holds nothing, for a suite that is about something else. */
export const NO_BUDGET: BudgetSnapshot = {
  items: [],
  payments: [],
  budgetTotalMinor: null,
  currency: "AUD",
};

export const vendorRow = (over: Partial<VendorRow> = {}): VendorRow => ({
  id: "ven_1",
  weddingId: WEDDING,
  directoryVendorId: null,
  name: "Bower & Bloom",
  category: "florals",
  status: "researching",
  contactName: null,
  email: null,
  phone: null,
  notes: null,
  quotedMinor: 480_000,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

export const lineRow = (over: Partial<BudgetItemRow> = {}): BudgetItemRow => ({
  id: "bit_1",
  weddingId: WEDDING,
  category: "florals",
  name: "Flowers",
  estimateMinor: null,
  quotedMinor: 480_000,
  actualMinor: null,
  unitPriceMinor: null,
  eventIds: null,
  headcount: null,
  notes: null,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
  vendorId: null,
  ...over,
});

export const paymentRow = (over: Partial<PaymentRow> = {}): PaymentRow => ({
  id: "pay_1",
  budgetItemId: "bit_1",
  label: "Deposit",
  amountMinor: 100_000,
  dueAt: null,
  paidAt: null,
  createdAt: 1,
  ...over,
});

const extra = (key: string, category: string, name: string, ask: string): BudgetExtra => ({
  key,
  category,
  name,
  ask,
  state: "new",
});

/** Some of cire-api's costs couples often miss, in its order. */
export const EXTRAS: BudgetExtra[] = [
  extra(
    "venue-overtime",
    "venue",
    "Venue overtime",
    "What does it cost if we stay past the end time?",
  ),
  extra("corkage", "venue", "Corkage", "Do you charge corkage if we bring our own drinks?"),
  extra(
    "weekend-holiday-surcharge",
    "venue",
    "Weekend or public holiday surcharge",
    "Do you charge more on a weekend or a public holiday?",
  ),
  extra("postage", "stationery", "Postage", "What will each invitation cost to post?"),
  extra("insurance", "other", "Insurance", "What are we covered for if we have to cancel?"),
];

export const enquiryRow = (over: Partial<EnquiryListItem> = {}): EnquiryListItem => ({
  id: "enq_1",
  weddingId: WEDDING,
  directoryVendorId: "dv_1",
  vendorId: "ven_1",
  zapChatId: null,
  routing: "thread",
  emailCarriesAddress: false,
  emailed: false,
  emailFailed: false,
  emailedUnclaimed: false,
  senderLeft: false,
  status: "quoted",
  createdBy: "p_me",
  quotedMinor: 480_000,
  lastMessageAt: 1,
  createdAt: 1,
  updatedAt: 1,
  vendorName: "Bower & Bloom",
  category: "florals",
  ...over,
});

/** What an enquiry's thread is given while its vendor is in no budget and nothing is asked. */
export const NOT_IN_BUDGET = {
  inBudget: null,
  choice: null,
  busy: false,
  out: null,
  refusal: null,
  onAddToBudget: () => {},
  onLinkLine: () => {},
  onNewLine: () => {},
  onCancelChoice: () => {},
};

export const taskRow = (over: Partial<TaskRow> = {}): TaskRow => ({
  id: "tsk_1",
  weddingId: WEDDING,
  title: "Book the suppliers you most want",
  notes: null,
  timeframeBucket: "9m",
  dueAt: null,
  status: "open",
  sortOrder: 0,
  createdAt: 1,
  completedAt: null,
  assigneeHostIds: [],
  templateItem: "book-key-suppliers",
  ...over,
});

interface BookingReceipt {
  status: string;
  bookedAt: number;
  line: {
    id: string;
    change: "made" | "linked" | "quoted";
    quotedMinor: number | null;
    was: number | null;
    at: number;
  } | null;
  task: { id: string; completedAt: number } | null;
}

export interface Sent {
  method: string;
  path: string;
  body: unknown;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/**
 * cire-api's vendor, budget and task routes over rows held here. `refuse`
 * answers one request with a status; `hold` keeps one back until released.
 * A request is served when it is sent, and a held one answers with what it was
 * served then, as a slow network does. `drop` serves one and loses its answer.
 * `writes` lists what was sent as `METHOD /path`. As in cire-api, a booking
 * answers an item it did not make without its events or its headcount.
 */
export function createVendorBudgetServer() {
  const state = {
    vendors: [] as VendorRow[],
    items: [] as BudgetItemRow[],
    payments: [] as PaymentRow[],
    tasks: [] as TaskRow[],
    enquiries: [] as EnquiryListItem[],
    vendorLinks: true as boolean,
    budgetTotalMinor: null as number | null,
    extras: undefined as BudgetExtra[] | undefined,
    dismissed: new Set<string>(),
  };
  const sent: Sent[] = [];
  const refusals: Array<{ of: string; status: number; body: unknown }> = [];
  const holds: Array<{ of: string; until: Promise<void> }> = [];
  const drops: Array<{ of: string }> = [];
  let made = 0;

  const snapshot = (): BudgetSnapshot => ({
    items: structuredClone(state.items),
    payments: structuredClone(state.payments),
    budgetTotalMinor: state.budgetTotalMinor,
    currency: "AUD",
    events: [],
    rsvpsClosed: false,
    ...(state.vendorLinks ? { vendorLinks: true as const } : undefined),
    ...(state.extras && {
      extras: state.extras.map((offered) => ({ ...offered, state: extraState(offered.key) })),
    }),
  });
  const extraState = (key: string): BudgetExtra["state"] => {
    if (state.items.some((it) => it.extraKey === key)) return "added";
    return state.dismissed.has(key) ? "dismissed" : "new";
  };

  const addExtras = (keys: string[]) => {
    let added = 0;
    for (const key of keys) {
      const { category, name } = state.extras!.find((offered) => offered.key === key)!;
      state.dismissed.delete(key);
      if (state.items.some((it) => it.extraKey === key)) continue;
      made += 1;
      added += 1;
      const sortOrder = 100 + made;
      state.items.push(
        lineRow({
          id: `bit_new${made}`,
          category,
          name,
          quotedMinor: null,
          sortOrder,
          extraKey: key,
        }),
      );
    }
    return json({ added, items: state.items.filter((it) => keys.includes(it.extraKey ?? "")) });
  };

  const dismissExtra = (key: string) => {
    if (extraState(key) === "added") return json({ error: "extra_on_budget" }, 409);
    state.dismissed.add(key);
    return json({ ok: true });
  };

  const addFirst = (vendorId: string, quotedMinor?: number | null, name?: string) => {
    const vendor = state.vendors.find((v) => v.id === vendorId);
    if (!vendor) return json({ error: "vendor_not_found" }, 404);
    const held = state.items.find((it) => it.vendorId === vendorId);
    if (held && name === undefined)
      return json({ item: held, budgetItemId: held.id, created: false });
    made += 1;
    const item = lineRow({
      id: `bit_new${made}`,
      name: name ?? vendor.name,
      category: vendor.category,
      quotedMinor:
        name === undefined ? (quotedMinor === undefined ? vendor.quotedMinor : quotedMinor) : null,
      createdAt: 100 + made,
      vendorId,
    });
    state.items.push(item);
    return json({ item, budgetItemId: item.id, created: true }, 201);
  };

  const editLine = (id: string, body: Record<string, unknown>) => {
    const item = state.items.find((it) => it.id === id);
    if (!item) return json({ error: "budget_item_not_found" }, 404);
    Object.assign(item, body, { updatedAt: item.updatedAt + 1 });
    return json({ item });
  };

  const patchLine = (id: string, body: Record<string, unknown>) => {
    const perHead = body["perHead"] as { unitPriceMinor: number } | undefined;
    const priced = perHead ?? state.items.find((it) => it.id === id)?.unitPriceMinor;
    if (!priced) return editLine(id, body);
    return editLine(id, {
      ...body,
      estimateMinor: null,
      perHead: undefined,
      ...(perHead && { unitPriceMinor: perHead.unitPriceMinor }),
      headcount: { expected: 2, confirmed: 1 },
    });
  };

  const payment = (method: string, path: string, body: Record<string, unknown>) => {
    const [, , , budgetItemId, , id] = path.split("/");
    const held = state.payments.find((p) => p.id === id);
    if (method === "POST") {
      made += 1;
      const added = paymentRow({ ...body, id: `pay_new${made}`, budgetItemId: budgetItemId! });
      state.payments.push(added);
      return json({ payment: added });
    }
    if (method === "PATCH") {
      if (!held) return json({ error: "payment_not_found" }, 404);
      Object.assign(held, { paidAt: body["paid"] ? 9 : null });
      return json({ payment: held });
    }
    state.payments = state.payments.filter((p) => p.id !== id);
    return json({ ok: true });
  };

  const linkLine = (id: string, body: { vendorId: string | null; from: string | null }) => {
    const item = state.items.find((it) => it.id === id);
    if (!item) return json({ error: "budget_item_not_found" }, 404);
    if (body.vendorId !== null && !state.vendors.some((v) => v.id === body.vendorId))
      return json({ error: "vendor_not_found" }, 404);
    if (![null, body.vendorId, body.from].includes(item.vendorId ?? null))
      return json({ error: "line_has_another_vendor" }, 409);
    return editLine(id, { vendorId: body.vendorId });
  };

  const asAnswered = ({ eventIds: _events, headcount: _headcount, ...item }: BudgetItemRow) => item;

  let clock = 1000;
  const book = (id: string, seen: number | null) => {
    const vendor = state.vendors.find((v) => v.id === id);
    if (!vendor) return json({ error: "vendor_not_found" }, 404);
    if (vendor.status === "booked")
      return json({ booked: false, vendor, line: null, task: null, undo: null });
    if (vendor.quotedMinor !== seen) return json({ error: "booking_changed" }, 409);
    clock += 1000;
    const { status, quotedMinor } = vendor;
    const theirs = state.items.filter((it) => it.vendorId === id);
    const free = state.items.filter(
      (it) => it.category === vendor.category && it.vendorId === null && it.actualMinor === null,
    );
    const [only] = theirs;
    const [one] = free;
    let line: {
      change: "made" | "linked" | "quoted";
      item: BudgetItemRow;
      was: number | null;
    } | null = null;
    if (only) {
      if (theirs.length === 1 && quotedMinor !== null && quotedMinor !== only.quotedMinor) {
        line = { change: "quoted", item: only, was: only.quotedMinor };
        Object.assign(only, { quotedMinor, updatedAt: clock });
      }
    } else if (
      one &&
      free.length === 1 &&
      vendor.category !== "other" &&
      (quotedMinor !== null || one.quotedMinor === null)
    ) {
      line = { change: "linked", item: one, was: one.quotedMinor };
      Object.assign(one, { vendorId: id, quotedMinor, updatedAt: clock });
    } else if (quotedMinor !== null) {
      made += 1;
      const item = lineRow({
        id: `bit_new${made}`,
        name: vendor.name,
        category: vendor.category,
        quotedMinor,
        createdAt: clock,
        updatedAt: clock,
        vendorId: id,
      });
      state.items.push(item);
      line = { change: "made", item, was: null };
    }
    const task =
      vendor.category === "venue"
        ? state.tasks.find((t) => t.templateItem === "book-venues" && t.status === "open")
        : undefined;
    if (task) Object.assign(task, { status: "done", completedAt: clock });
    Object.assign(vendor, { status: "booked", updatedAt: clock });
    return json({
      booked: true,
      vendor,
      line: line && {
        change: line.change,
        item: line.change === "made" ? line.item : asAnswered(line.item),
      },
      task: task ?? null,
      undo: {
        status,
        bookedAt: clock,
        line: line && {
          id: line.item.id,
          change: line.change,
          quotedMinor: line.item.quotedMinor,
          was: line.was,
          at: clock,
        },
        task: task ? { id: task.id, completedAt: clock } : null,
      },
    });
  };

  const unbook = (id: string, receipt: BookingReceipt) => {
    const vendor = state.vendors.find((v) => v.id === id);
    if (!vendor) return json({ error: "vendor_not_found" }, 404);
    if (vendor.status !== "booked" || vendor.updatedAt !== receipt.bookedAt)
      return json({ error: "booking_changed" }, 409);
    clock += 1000;
    const kept: string[] = [];
    let line: { item: ReturnType<typeof asAnswered> } | { removed: string } | null = null;
    const item = state.items.find((it) => it.id === receipt.line?.id);
    if (receipt.line && item) {
      const paid = state.payments.some((p) => p.budgetItemId === item.id);
      const { change, at, was } = receipt.line;
      if (item.vendorId !== id || item.updatedAt !== at || (change === "made" && paid))
        kept.push("budget");
      else if (change === "made") {
        state.items = state.items.filter((it) => it !== item);
        line = { removed: item.id };
      } else {
        Object.assign(item, { quotedMinor: was, updatedAt: clock });
        if (change === "linked") item.vendorId = null;
        line = { item: asAnswered(item) };
      }
    }
    const done = state.tasks.find((t) => t.id === receipt.task?.id && t.status === "done");
    const holder = receipt.task
      ? state.vendors.find(
          (v) => v.id !== id && v.category === vendor.category && v.status === "booked",
        )
      : undefined;
    const reopens = !holder && done?.completedAt === receipt.task?.completedAt;
    if (done && reopens) Object.assign(done, { status: "open", completedAt: null });
    else if (done) kept.push("checklist");
    Object.assign(vendor, { status: receipt.status, updatedAt: clock });
    return json({
      vendor,
      line,
      task: done && reopens ? done : null,
      kept,
      heldBy: (done && holder?.name) ?? null,
    });
  };

  const serve = ({ method, path, body }: Sent): Response => {
    const [, collection, id, last] = path.split("/").map(decodeURIComponent);
    const patch = (body ?? {}) as Record<string, unknown>;
    if (method === "GET" && path === "/vendors") return json({ vendors: state.vendors });
    if (method === "GET" && path === "/budget") return json(snapshot());
    if (method === "GET" && path === "/tasks") return json({ tasks: state.tasks });
    if (method === "GET" && path === "/enquiries")
      return json({ enquiries: state.enquiries, nextCursor: null });
    if (method === "GET" && path.endsWith("/messages")) return json({ messages: [], ended: false });
    if (method === "GET" && path === "/settings")
      return json({ wedding: { id: WEDDING, currency: "AUD" } });
    if (method === "POST" && last === "book")
      return book(id!, patch["quotedMinor"] as number | null);
    if (method === "POST" && last === "unbook") return unbook(id!, body as BookingReceipt);
    if (method === "POST" && last === "budget-lines")
      return addFirst(id!, undefined, patch["name"] as string | undefined);
    if (method === "POST" && last === "add-to-budget") {
      const enquiry = state.enquiries.find((e) => e.id === id)!;
      const answer = addFirst(enquiry.vendorId, enquiry.quotedMinor);
      return state.vendorLinks ? answer : json({ budgetItemId: "bit_new1" }, 201);
    }
    if (method === "POST" && path === "/vendors") {
      const vendor = vendorRow({ ...(patch as Partial<VendorRow>), id: "ven_new" });
      state.vendors.push(vendor);
      return json({ vendor }, 201);
    }
    if (method === "PUT" && path.endsWith("/vendor"))
      return linkLine(path.split("/")[3]!, patch as { vendorId: string | null; from: string });
    if (path.includes("/payments")) return payment(method, path, patch);
    if (method === "PUT" && path === "/budget/total") {
      state.budgetTotalMinor = patch["budgetTotalMinor"] as number | null;
      return json({ ok: true });
    }
    if (method === "POST" && path === "/budget/extras") return addExtras(patch["keys"] as string[]);
    if (method === "POST" && path.endsWith("/dismiss")) return dismissExtra(path.split("/")[3]!);
    if (method === "POST" && path === "/budget/items") {
      made += 1;
      const item = lineRow({ quotedMinor: null, ...patch, id: `bit_new${made}` });
      state.items.push(item);
      return json({ item });
    }
    if (method === "PATCH" && path.startsWith("/budget/items/")) {
      return patchLine(path.split("/")[3]!, patch);
    }
    if (method === "PATCH" && collection === "vendors") {
      const vendor = state.vendors.find((v) => v.id === id)!;
      Object.assign(vendor, patch);
      return json({ vendor });
    }
    if (method === "PATCH" && collection === "tasks") {
      const task = state.tasks.find((t) => t.id === id)!;
      Object.assign(task, patch, { completedAt: patch["status"] === "done" ? 5 : null });
      return json({ task });
    }
    if (method === "DELETE" && collection === "vendors") {
      state.vendors = state.vendors.filter((v) => v.id !== id);
      for (const item of state.items) if (item.vendorId === id) item.vendorId = null;
      return json({ ok: true });
    }
    if (method === "DELETE" && path.startsWith("/budget/items/")) {
      const lineId = path.split("/")[3]!;
      const key = state.items.find((it) => it.id === lineId)?.extraKey;
      if (key) state.dismissed.add(key);
      state.items = state.items.filter((it) => it.id !== lineId);
      state.payments = state.payments.filter((p) => p.budgetItemId !== lineId);
      return json({ ok: true });
    }
    throw new Error(`unexpected ${method} ${path}`);
  };

  const take = <T extends { of: string }>(list: T[], request: string): T | undefined => {
    const at = list.findIndex((entry) => request.startsWith(entry.of));
    return at < 0 ? undefined : list.splice(at, 1)[0];
  };

  const authFetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const path = String(url).split(`/weddings/${WEDDING}`)[1] ?? String(url);
    const request: Sent = {
      method: init?.method ?? "GET",
      path,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    sent.push(request);
    const name = `${request.method} ${path}`;
    const refusal = take(refusals, name);
    const answer = refusal
      ? json(refusal.body, refusal.status)
      : json(...(await served(serve(request))));
    await take(holds, name)?.until;
    if (take(drops, name)) throw new TypeError("Failed to fetch");
    return answer;
  };
  const served = async (res: Response): Promise<[unknown, number]> => [
    await res.json(),
    res.status,
  ];

  return {
    state,
    sent,
    authFetch,
    writes: () => sent.filter((s) => s.method !== "GET").map((s) => `${s.method} ${s.path}`),
    reads: (path: string) => sent.filter((s) => s.method === "GET" && s.path === path).length,
    refuse: (of: string, status: number, body: unknown = {}) => refusals.push({ of, status, body }),
    drop: (of: string) => drops.push({ of }),
    hold(of: string): () => void {
      let release = () => {};
      holds.push({ of, until: new Promise<void>((resolve) => (release = resolve)) });
      return () => release();
    },
  };
}
