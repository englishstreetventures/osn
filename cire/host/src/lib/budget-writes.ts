import { apiUrl, type AuthFetch, isAuthExpired, redirectToLogin, weddingPath } from "./api";
import {
  type BudgetExtra,
  type BudgetItemRow,
  type BudgetSnapshot,
  isLineHidden,
  landBudget,
  type PaymentRow,
  peekCachedBudget,
  rereadBudget,
} from "./budget-store";
import { settleDelete } from "./undo-delete";
import { needsSignIn } from "./wedding-read";
import { createWriteQueue } from "./write-queue";

/** A budget line's name in the undo helper. */
export const budgetKey = (itemId: string): string => `budget:${itemId}`;

/** Where a write goes, and how the view reads the budget again when one is refused. */
export interface BudgetWriter {
  weddingId: string;
  authFetch: AuthFetch;
  /** Must invalidate the budget before it reads. */
  reread: () => void;
}

/** A writer for a view that shows part of the budget: a failed reread keeps what it shows. */
export const budgetWriter = (weddingId: string, authFetch: AuthFetch): BudgetWriter => ({
  weddingId,
  authFetch,
  reread: () => {
    rereadBudget(weddingId, authFetch).catch((err: unknown) => {
      if (needsSignIn(err)) redirectToLogin();
    });
  },
});

/** `null` when there is nothing to say, because the page is leaving for sign-in. */
export type LineResult<T> = { ok: true; answer: T } | { ok: false; refused: string | null };

async function send<T>(
  { reread }: BudgetWriter,
  request: () => Promise<Response>,
  words: { failed: string } & Partial<Record<string, string>>,
  answered: (answer: T) => void = () => {},
): Promise<LineResult<T>> {
  try {
    const res = await request();
    if (res.status === 401) {
      redirectToLogin();
      return { ok: false, refused: null };
    }
    if (res.ok) {
      const answer = (await res.json()) as T;
      answered(answer);
      return { ok: true, answer };
    }
    const { error } = ((await res.json().catch(() => null)) ?? {}) as { error?: string };
    reread();
    return { ok: false, refused: (error && words[error]) || words.failed };
  } catch (err) {
    if (isAuthExpired(err)) {
      redirectToLogin();
      return { ok: false, refused: null };
    }
    reread();
    return { ok: false, refused: words.failed };
  }
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const lineUrl = (weddingId: string, itemId: string) =>
  apiUrl(weddingPath(weddingId, `/budget/items/${encodeURIComponent(itemId)}`));

const inLineTurn = createWriteQueue();

/**
 * Sends a write that may change any of these lines in the turn of each, so that
 * its answer and a line's own write cannot cross. The turns are taken in one
 * order, so two of these never wait for each other.
 */
export const inTurnOfLines = <T>(
  itemIds: readonly string[],
  request: () => Promise<T>,
): Promise<T> =>
  itemIds
    .toSorted()
    .reduceRight<() => Promise<T>>((next, id) => () => inLineTurn(id, next), request)();

const newest = new Map<string, symbol>();

/** What a PATCH of a line may send. */
export interface LinePatch {
  estimateMinor?: number | null;
  quotedMinor?: number | null;
  actualMinor?: number | null;
  perHead?: { unitPriceMinor: number; eventIds?: string[] | null } | null;
  notes?: string | null;
}

const ESTIMATE_FIELDS = ["estimateMinor", "unitPriceMinor", "eventIds", "headcount"] as const;

const fieldsOf = (patch: LinePatch): (keyof BudgetItemRow)[] => [
  ...new Set(
    Object.keys(patch).flatMap((key): readonly (keyof BudgetItemRow)[] =>
      key === "perHead" || key === "estimateMinor" ? ESTIMATE_FIELDS : [key as keyof BudgetItemRow],
    ),
  ),
];

async function writeLine<Row extends Partial<BudgetItemRow>>(
  writer: BudgetWriter,
  itemId: string,
  fields: readonly (keyof BudgetItemRow)[],
  request: () => Promise<Response>,
  words: { failed: string } & Partial<Record<string, string>>,
  answered: (answer: { item: Row }) => void = () => {},
): Promise<LineResult<{ item: Row }>> {
  const mine = Symbol(itemId);
  const slot = (field: string) => `${itemId}.${field}`;
  for (const field of fields) newest.set(slot(field), mine);
  const result = await inLineTurn(itemId, () =>
    send<{ item: Row }>(writer, request, words, answered),
  );
  const still = fields.filter((field) => newest.get(slot(field)) === mine);
  for (const field of still) newest.delete(slot(field));
  if (!result.ok) return result;
  const { item } = result.answer;
  const written = Object.fromEntries([...still, "updatedAt"].map((f) => [f, item[f as keyof Row]]));
  landBudget(
    writer.weddingId,
    (s) => ({
      ...s,
      items: s.items.map((it) => (it.id === itemId ? { ...it, ...written } : it)),
    }),
    writer.reread,
  );
  return result;
}

/**
 * Change a line's figures. Writes to one line go one at a time, and each folds
 * into the cached line only the fields it sent, less any that a later write has
 * sent since: a link and a quote on their way together both stay. An estimate
 * and a price per head replace each other on the server, so either folds both.
 */
export const patchLine = (
  writer: BudgetWriter,
  itemId: string,
  patch: LinePatch,
  failed: string,
): Promise<LineResult<{ item: BudgetItemRow }>> =>
  writeLine(
    writer,
    itemId,
    fieldsOf(patch),
    () => writer.authFetch(lineUrl(writer.weddingId, itemId), jsonInit("PATCH", patch)),
    { failed },
  );

const inPaymentTurn = createWriteQueue();

const newestMark = new Map<string, symbol>();

/**
 * Say whether a payment has been paid. Writes to one payment go one at a time,
 * and only the last answer is folded in: "Mark paid" and its Undo can both be
 * on their way, and the payment ends as the later press left it.
 */
export async function markPayment(
  writer: BudgetWriter,
  { id, budgetItemId }: Pick<PaymentRow, "id" | "budgetItemId">,
  paid: boolean,
): Promise<LineResult<{ payment: PaymentRow }>> {
  const mine = Symbol(id);
  newestMark.set(id, mine);
  const result = await inPaymentTurn(id, () =>
    send<{ payment: PaymentRow }>(
      writer,
      () =>
        writer.authFetch(
          `${lineUrl(writer.weddingId, budgetItemId)}/payments/${encodeURIComponent(id)}`,
          jsonInit("PATCH", { paid }),
        ),
      {
        failed: "Couldn't update that payment.",
        payment_not_found: "That payment is no longer in the budget.",
      },
    ),
  );
  if (newestMark.get(id) !== mine) return result;
  newestMark.delete(id);
  if (!result.ok) return result;
  const { payment } = result.answer;
  landBudget(
    writer.weddingId,
    (s) => ({ ...s, payments: s.payments.map((p) => (p.id === id ? payment : p)) }),
    writer.reread,
  );
  return result;
}

interface LinkOut {
  confirmed?: string | null;
}

const linksOut = new Map<string, LinkOut>();

/** What a link answers: the line's own columns, without its headcount. */
export type LinkedLine = Pick<BudgetItemRow, "id" | "vendorId" | "updatedAt">;

/** Link a line to a vendor, or with `null` to nobody. The link it replaces goes
 *  with it, so one a co-host has made since is left alone: the one it had when
 *  this was pressed, or the one this page's own earlier write has made of it. */
export async function linkLine(
  writer: BudgetWriter,
  itemId: string,
  vendorId: string | null,
): Promise<LineResult<{ item: LinkedLine }>> {
  const seen =
    peekCachedBudget(writer.weddingId)?.items.find((it) => it.id === itemId)?.vendorId ?? null;
  const before = linksOut.get(itemId);
  const mine: LinkOut = {};
  linksOut.set(itemId, mine);
  const result = await writeLine<LinkedLine>(
    writer,
    itemId,
    ["vendorId"],
    () => {
      mine.confirmed = before?.confirmed;
      const from = mine.confirmed === undefined ? seen : mine.confirmed;
      return writer.authFetch(
        `${lineUrl(writer.weddingId, itemId)}/vendor`,
        jsonInit("PUT", { vendorId, from }),
      );
    },
    {
      failed:
        vendorId === null
          ? "Couldn't unlink that line. Try again."
          : "Couldn't link that line. Try again.",
      line_has_another_vendor: "Someone else has just linked that line to another vendor.",
      budget_item_not_found: "That line is no longer in the budget.",
      vendor_not_found: "That vendor is no longer in My vendors.",
    },
    ({ item }) => {
      mine.confirmed = item.vendorId ?? null;
    },
  );
  if (linksOut.get(itemId) === mine) linksOut.delete(itemId);
  return result;
}

/** What an add answers. `item` and `created` are absent from an API older than
 *  the vendor link. */
export interface AddedLine {
  item?: BudgetItemRow;
  created?: boolean;
}

const ADD_WORDS = {
  failed: "Couldn't add that line. Try again.",
  vendor_not_found: "That vendor is no longer in My vendors.",
  enquiry_not_found: "That enquiry, or its vendor, is no longer here.",
};

async function sendUntilShown(
  writer: BudgetWriter,
  request: () => Promise<Response>,
  settled: Set<string> = new Set(),
): Promise<LineResult<AddedLine>> {
  const result = await send<AddedLine>(writer, request, ADD_WORDS);
  const held = result.ok && result.answer.created === false ? result.answer.item?.id : undefined;
  if (held === undefined || !isLineHidden(held) || settled.has(held)) return result;
  await settleDelete(budgetKey(held));
  return sendUntilShown(writer, request, settled.add(held));
}

/**
 * Put a vendor in the budget, through whichever route asks for it, and fold the
 * line into the cached budget. The server answers the line there is rather than
 * make a second. When that one is on its way out here, its delete is seen
 * through and the add is sent again, until the answer is a line that is shown.
 */
export async function addLine(
  writer: BudgetWriter,
  request: () => Promise<Response>,
): Promise<LineResult<AddedLine>> {
  const result = await sendUntilShown(writer, request);
  if (!result.ok) return result;
  const { item } = result.answer;
  if (!item) {
    writer.reread();
    return result;
  }
  landBudget(
    writer.weddingId,
    (s) => ({ ...s, items: [...s.items.filter((it) => it.id !== item.id), item] }),
    writer.reread,
  );
  return result;
}

/** A vendor's first line, or with a `name` a further one. */
export const addVendorLine = (
  writer: BudgetWriter,
  vendorId: string,
  name?: string,
): Promise<LineResult<AddedLine>> =>
  addLine(writer, () =>
    writer.authFetch(
      apiUrl(
        weddingPath(writer.weddingId, `/vendors/${encodeURIComponent(vendorId)}/budget-lines`),
      ),
      jsonInit("POST", name === undefined ? {} : { name }),
    ),
  );

const extrasUrl = (weddingId: string, rest = "") =>
  apiUrl(weddingPath(weddingId, `/budget/extras${rest}`));

const withExtra = (
  snapshot: BudgetSnapshot,
  key: string,
  state: BudgetExtra["state"],
): BudgetSnapshot => ({
  ...snapshot,
  extras: snapshot.extras?.map((extra) => (extra.key === key ? { ...extra, state } : extra)),
});

/** What adding a cost answers: its line, whoever added it. */
interface AddedExtras {
  added: number;
  items: BudgetItemRow[];
}

/**
 * Add a cost couples often miss as a line, and fold the line into the cached
 * budget. The server answers the line there is rather than make a second, so
 * one being deleted here has its delete seen through first. `arriving` is
 * called with the line before it is on the page.
 */
export async function addExtra(
  writer: BudgetWriter,
  { key, name }: Pick<BudgetExtra, "key" | "name">,
  arriving: (item: BudgetItemRow) => void = () => {},
): Promise<LineResult<AddedExtras>> {
  const held = peekCachedBudget(writer.weddingId)?.items.filter((it) => it.extraKey === key) ?? [];
  for (const line of held) if (isLineHidden(line.id)) await settleDelete(budgetKey(line.id));
  const result = await send<AddedExtras>(
    writer,
    () => writer.authFetch(extrasUrl(writer.weddingId), jsonInit("POST", { keys: [key] })),
    { failed: `Couldn't add “${name}”. Try again in a moment.` },
  );
  if (!result.ok) return result;
  const { items } = result.answer;
  items.forEach(arriving);
  const ids = new Set(items.map((it) => it.id));
  landBudget(
    writer.weddingId,
    (s) =>
      withExtra(
        { ...s, items: [...s.items.filter((it) => !ids.has(it.id)), ...items] },
        key,
        "added",
      ),
    writer.reread,
  );
  return result;
}

/** Record that the couple do not need a cost. One with a line is refused. */
export async function dismissExtra(
  writer: BudgetWriter,
  { key, name }: Pick<BudgetExtra, "key" | "name">,
  keepalive: boolean,
): Promise<LineResult<{ ok: true }>> {
  const result = await send<{ ok: true }>(
    writer,
    () =>
      writer.authFetch(extrasUrl(writer.weddingId, `/${encodeURIComponent(key)}/dismiss`), {
        method: "POST",
        keepalive,
      }),
    {
      failed: `Couldn't dismiss “${name}”. It is back in the list.`,
      extra_on_budget: `“${name}” is already in the budget, so it stays here. Delete the item to take it off.`,
    },
  );
  if (result.ok) landBudget(writer.weddingId, (s) => withExtra(s, key, "dismissed"), writer.reread);
  return result;
}
