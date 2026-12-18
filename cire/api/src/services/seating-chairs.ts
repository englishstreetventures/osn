/** A table's shape, as far as its chairs go. */
export type TableKind = "round" | "long" | "top";

/** The chairs on side A of a long table: the stored split, or half rounded
 *  up, never more than the table has. `null` for a table with no sides. */
export function sideA(kind: string, capacity: number, seatsA: number | null): number | null {
  if (kind !== "long") return null;
  return Math.min(seatsA ?? Math.ceil(capacity / 2), capacity);
}

/** One guest at a table and the chair the database holds for them. */
export interface SeatRow {
  guestId: string;
  seat: number | null;
}

/** What a chair-count change does to one table. */
export interface Renumbered {
  /** Side A's new chair count; `null` for a table with no sides. */
  seatsA: number | null;
  /** Every guest who stays, with their new chair. */
  seats: SeatRow[];
  /** The guests who go back to Not seated, the first to go first. */
  unseated: string[];
}

/**
 * Which stored chairs count: one in range that no earlier guest holds. A
 * guest whose chair is `null`, past the capacity or a second holder's has no
 * chair. Rows are taken in the order given.
 */
export function heldChairs(rows: readonly SeatRow[], capacity: number): Map<string, number> {
  const held = new Map<string, number>();
  const taken = new Set<number>();
  for (const row of rows) {
    const seat = row.seat;
    if (seat === null || seat < 0 || seat >= capacity || taken.has(seat)) continue;
    taken.add(seat);
    held.set(row.guestId, seat);
  }
  return held;
}

type Slot = { side: "a" | "b" | null; guestId: string | null };

/**
 * The chairs of a table after its capacity changes from `table.capacity` to
 * `capacity`. Chairs are added to a long table's shorter side (side A on a
 * tie), at the end of that side; a table with no sides gets them at the end.
 * Removing chairs first unseats as many guests as no longer fit: guests with
 * no chair, then those in the highest chairs. It then takes free chairs, the
 * highest first; on a long table from the longer side (side B on a tie), or
 * from the other side when the longer has none free. No guest changes side.
 * The chairs left are numbered again from 0, in order, and a guest who had no
 * chair takes the lowest free one.
 */
export function renumber(
  table: { kind: string; capacity: number; seatsA: number | null },
  rows: readonly SeatRow[],
  capacity: number,
): Renumbered {
  const a = sideA(table.kind, table.capacity, table.seatsA);
  const held = heldChairs(
    rows.toSorted((x, y) => (x.seat ?? Infinity) - (y.seat ?? Infinity)),
    table.capacity,
  );
  const slots: Slot[] = Array.from({ length: table.capacity }, (_, i) => ({
    side: a === null ? null : i < a ? "a" : "b",
    guestId: null,
  }));
  for (const [guestId, seat] of held) slots[seat]!.guestId = guestId;
  const chairless = rows
    .filter((row) => !held.has(row.guestId))
    .map((row) => row.guestId)
    .toSorted()
    .toReversed();

  const unseated: string[] = [];
  let over = Math.max(0, rows.length - capacity);
  while (over > 0 && chairless.length > 0) {
    unseated.push(chairless.shift()!);
    over -= 1;
  }
  for (let i = slots.length - 1; over > 0 && i >= 0; i -= 1) {
    const slot = slots[i]!;
    if (slot.guestId === null) continue;
    unseated.push(slot.guestId);
    slot.guestId = null;
    over -= 1;
  }

  const count = (side: Slot["side"]) => slots.filter((slot) => slot.side === side).length;
  for (let added = table.capacity; added < capacity; added += 1) {
    if (a === null) {
      slots.push({ side: null, guestId: null });
    } else if (count("a") <= count("b")) {
      slots.splice(count("a"), 0, { side: "a", guestId: null });
    } else {
      slots.push({ side: "b", guestId: null });
    }
  }
  for (let removed = capacity; removed < table.capacity; removed += 1) {
    const freeOn = (side: Slot["side"]) =>
      slots.findLastIndex((slot) => slot.side === side && slot.guestId === null);
    let at: number;
    if (a === null) {
      at = freeOn(null);
    } else {
      const longer = count("a") > count("b") ? "a" : "b";
      const other = longer === "a" ? "b" : "a";
      at = freeOn(longer);
      if (at < 0) at = freeOn(other);
    }
    slots.splice(at, 1);
  }

  for (const guestId of chairless.toReversed()) {
    const free = slots.findIndex((slot) => slot.guestId === null);
    slots[free]!.guestId = guestId;
  }

  return {
    seatsA: a === null ? null : count("a"),
    seats: slots.flatMap((slot, seat) =>
      slot.guestId === null ? [] : [{ guestId: slot.guestId, seat }],
    ),
    unseated,
  };
}
