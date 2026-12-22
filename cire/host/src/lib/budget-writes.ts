import { apiUrl, type AuthFetch, isAuthExpired, redirectToLogin, weddingPath } from "./api";
import {
  type BudgetItemRow,
  isLineHidden,
  landBudget,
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
): Promise<LineResult<T>> {
  try {
    const res = await request();
    if (res.status === 401) {
      redirectToLogin();
      return { ok: false, refused: null };
    }
    if (res.ok) return { ok: true, answer: (await res.json()) as T };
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

const newest = new Map<string, symbol>();

/** What a PATCH of a line may send. */
export interface LinePatch {
  estimateMinor?: number | null;
  quotedMinor?: number | null;
  actualMinor?: number | null;
  perHead?: { unitPriceMinor: number; eventIds?: string[] | null } | null;
}

const PER_HEAD_FIELDS = ["unitPriceMinor", "eventIds", "headcount"] as const;

const fieldsOf = (patch: LinePatch): (keyof BudgetItemRow)[] =>
  Object.keys(patch).flatMap((key) =>
    key === "perHead" ? [...PER_HEAD_FIELDS] : [key as keyof BudgetItemRow],
  );

async function writeLine(
  writer: BudgetWriter,
  itemId: string,
  fields: readonly (keyof BudgetItemRow)[],
  request: () => Promise<Response>,
  words: { failed: string } & Partial<Record<string, string>>,
): Promise<LineResult<{ item: BudgetItemRow }>> {
  const mine = Symbol(itemId);
  const slot = (field: string) => `${itemId}.${field}`;
  for (const field of fields) newest.set(slot(field), mine);
  const result = await inLineTurn(itemId, () =>
    send<{ item: BudgetItemRow }>(writer, request, words),
  );
  const still = fields.filter((field) => newest.get(slot(field)) === mine);
  for (const field of still) newest.delete(slot(field));
  if (!result.ok) return result;
  const { item } = result.answer;
  const written = Object.fromEntries([...still, "updatedAt"].map((f) => [f, item[f as "id"]]));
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
 * sent since: a link and a quote on their way together both stay.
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

/** Link a line to a vendor, or with `null` to nobody. The link it had when this
 *  was pressed goes with it, so one a co-host has made since is left alone. */
export function linkLine(
  writer: BudgetWriter,
  itemId: string,
  vendorId: string | null,
): Promise<LineResult<{ item: BudgetItemRow }>> {
  const from =
    peekCachedBudget(writer.weddingId)?.items.find((it) => it.id === itemId)?.vendorId ?? null;
  return writeLine(
    writer,
    itemId,
    ["vendorId"],
    () =>
      writer.authFetch(
        `${lineUrl(writer.weddingId, itemId)}/vendor`,
        jsonInit("PUT", { vendorId, from }),
      ),
    {
      failed:
        vendorId === null
          ? "Couldn't unlink that line. Try again."
          : "Couldn't link that line. Try again.",
      line_has_another_vendor: "Someone else has just linked that line to another vendor.",
      budget_item_not_found: "That line is no longer in the budget.",
      vendor_not_found: "That vendor is no longer in My vendors.",
    },
  );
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
};

/**
 * Put a vendor in the budget, through whichever route asks for it, and fold the
 * line into the cached budget. The server answers the line there is rather than
 * make a second. When that one is on its way out here, its delete is seen
 * through first and the add is sent once more.
 */
export async function addLine(
  writer: BudgetWriter,
  request: () => Promise<Response>,
): Promise<LineResult<AddedLine>> {
  let result = await send<AddedLine>(writer, request, ADD_WORDS);
  if (result.ok && result.answer.created === false && isLineHidden(result.answer.item?.id ?? "")) {
    await settleDelete(budgetKey(result.answer.item!.id));
    result = await send<AddedLine>(writer, request, ADD_WORDS);
  }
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
