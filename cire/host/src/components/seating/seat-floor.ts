import { createMemo, createSignal } from "solid-js";

import { guestName, refusalMessage, type SeatingChart } from "../../lib/seating-api";
import type { ArrangeController, WriteOutcome } from "../../lib/seating-arrange-controller";
import {
  type AsideOffer,
  asideOffer,
  bestRun,
  type ChairRun,
  dropMoves,
  fitsWords,
  leftoverWords,
  nextFreeChair,
  partyChairs,
  partyMoves,
  partyOf,
  rankTables,
  readChairZone,
  type TableSuggestion,
} from "../../lib/seating-seats";
import type { TableFit } from "./FloorTable";

/** Who is being seated: one guest, or the household's guests still to seat. */
export type SeatPick = { guestId: string } | { householdId: string };

/** Where a guest or party would go: a chair, or a table's top (`seat: null`). */
export interface SeatTarget {
  tableId: string;
  seat: number | null;
}

/** The chairs a pick would take at one table, each with the first name shown there. */
export interface SeatPreview {
  tableId: string;
  seats: ReadonlyMap<number, string>;
}

/** A drop on a held chair by a guest with no chair: asked before it lands. */
export interface ReplaceAsk {
  guestId: string;
  tableId: string;
  seat: number;
}

/** The party a pick or drag stands for, in chart order. */
export interface ActiveParty {
  pick: SeatPick;
  firstNames: string[];
  size: number;
}

interface Deps {
  chart: () => SeatingChart | null;
  /** The arrange controller, once its chunk has loaded; `null` for a viewer. */
  controller: () => Promise<ArrangeController | null>;
  /** The controller if its chunk has loaded already, so a write starts in
   *  the same tick as the press. */
  loaded: () => ArrangeController | null;
  /** The controller's change count: an offer lives until it moves. */
  version: () => number;
  /** The same count, read now rather than tracked. */
  versionNow: () => number;
  status: () => string;
  say: (text: string) => void;
  /** Feedback on a landed or refused write. */
  felt: (ok: boolean) => void;
}

const isParty = (pick: SeatPick | null): pick is { householdId: string } =>
  pick !== null && "householdId" in pick;

const sameTarget = (a: SeatTarget | null, b: SeatTarget | null) =>
  a !== null && b !== null && a.tableId === b.tableId && a.seat === b.seat;

/**
 * Seating guests on the floor ([[cire/host/DESIGN.md]] §Seat guests): who is
 * picked or dragged, where the pointer aims, the chairs that would be taken,
 * which tables fit a party, the offer to seat the rest of a household beside
 * a guest just seated, and the question before a guest takes a held chair.
 * Every write goes through the arrange controller, so each is one undo step.
 */
export function createSeatFloor(deps: Deps) {
  const [picked, setPicked] = createSignal<SeatPick | null>(null);
  const [dragged, setDragged] = createSignal<SeatPick | null>(null);
  const [aimed, setAimed] = createSignal<SeatTarget | null>(null);
  const [armed, setArmed] = createSignal<SeatTarget | null>(null);
  const [offerHeld, setOfferHeld] = createSignal<{ offer: AsideOffer; version: number } | null>(
    null,
  );
  const [offerHot, setOfferHot] = createSignal(false);
  const [offerArmed, setOfferArmed] = createSignal(false);
  const [ask, setAsk] = createSignal<ReplaceAsk | null>(null);

  const offer = createMemo(() => {
    const held = offerHeld();
    return held && held.version === deps.version() ? held.offer : null;
  });

  const active = () => dragged() ?? picked();

  const party = createMemo((): ActiveParty | null => {
    const chart = deps.chart();
    const current = active();
    if (!chart || !current) return null;
    if (isParty(current)) {
      const guests = partyOf(chart, current.householdId);
      return guests.length === 0
        ? null
        : { pick: current, firstNames: guests.map((g) => g.firstName), size: guests.length };
    }
    const guest = chart.guests.find((g) => g.id === current.guestId);
    return guest ? { pick: current, firstNames: [guest.firstName], size: 1 } : null;
  });

  const runs = createMemo((): ReadonlyMap<string, ChairRun | null> | null => {
    const chart = deps.chart();
    const now = party();
    if (!chart || !now || now.size < 2) return null;
    return new Map(chart.tables.map((t) => [t.id, bestRun(t, chart, now.size)]));
  });

  const fitOf = (tableId: string): TableFit | null | undefined => {
    const all = runs();
    if (!all) return undefined;
    const run = all.get(tableId);
    if (!run) return null;
    return { words: fitsWords(run), together: run.together, size: run.seats.length };
  };

  const chairsFor = (target: SeatTarget): number[] => {
    const chart = deps.chart();
    const now = party();
    const table = chart?.tables.find((t) => t.id === target.tableId);
    if (!chart || !now || !table) return [];
    if (isParty(now.pick)) {
      if (target.seat === null) return bestRun(table, chart, now.size)?.seats ?? [];
      return partyChairs(table, chart, now.size, target.seat);
    }
    const guestId = now.pick.guestId;
    if (target.seat === null) {
      const chair = nextFreeChair(table, chart, guestId);
      return chair === null ? [] : [chair];
    }
    const seat = target.seat;
    const held = chart.guests.some((g) => g.tableId === table.id && g.seat === seat);
    return held ? [] : [seat];
  };

  const preview = createMemo((): SeatPreview | null => {
    const chart = deps.chart();
    const shown = offer();
    if (chart && shown && (offerHot() || offerArmed())) {
      const tableId = shown.moves[0]?.tableId;
      if (!tableId) return null;
      const name = (id: string) => chart.guests.find((g) => g.id === id)?.firstName ?? "";
      return {
        tableId,
        seats: new Map(
          shown.moves.flatMap((m) => (m.seat === null ? [] : [[m.seat, name(m.guestId)]])),
        ),
      };
    }
    const target = armed() ?? aimed();
    const now = party();
    if (!target || !now) return null;
    const seats = chairsFor(target);
    if (seats.length === 0) return null;
    return {
      tableId: target.tableId,
      seats: new Map(seats.map((seat, i) => [seat, now.firstNames[i] ?? ""])),
    };
  });

  const lit = () => (party() ? ((armed() ?? aimed())?.tableId ?? null) : null);

  const suggestions = createMemo((): TableSuggestion[] => {
    const chart = deps.chart();
    const current = picked();
    if (!chart || !isParty(current)) return [];
    return rankTables(chart, current.householdId).slice(0, 3);
  });

  function clearAim() {
    setAimed(null);
    setArmed(null);
  }

  function pick(next: SeatPick | null) {
    setPicked(next);
    clearAim();
  }

  function dropOffer() {
    setOfferHeld(null);
    setOfferHot(false);
    setOfferArmed(false);
  }

  function landed(out: WriteOutcome) {
    deps.felt(out.ok);
    return out.ok;
  }

  function offerAfter(guestId: string) {
    const chart = deps.chart();
    const next = chart ? asideOffer(chart, guestId) : null;
    setOfferHot(false);
    setOfferArmed(false);
    setOfferHeld(next ? { offer: next, version: deps.versionNow() } : null);
  }

  async function seatGuest(guestId: string, target: SeatTarget): Promise<boolean> {
    const controller = deps.loaded() ?? (await deps.controller());
    const chart = deps.chart();
    if (!controller || !chart) return false;
    if (target.seat === null) {
      const guest = chart.guests.find((g) => g.id === guestId);
      if (guest?.tableId === target.tableId) return true;
      const ok = landed(await controller.seatOne(guestId, target.tableId));
      if (ok) offerAfter(guestId);
      return ok;
    }
    const plan = dropMoves(chart, guestId, { tableId: target.tableId, seat: target.seat });
    if (plan.kind === "none") return true;
    if (plan.kind === "replace") {
      setAsk({ guestId, tableId: target.tableId, seat: target.seat });
      return false;
    }
    if (plan.kind === "seat") {
      const ok = landed(await controller.seatOne(guestId, target.tableId, target.seat));
      if (ok) offerAfter(guestId);
      return ok;
    }
    return landed(await controller.seat(plan.moves));
  }

  async function seatParty(householdId: string, target: SeatTarget): Promise<boolean> {
    const controller = deps.loaded() ?? (await deps.controller());
    const chart = deps.chart();
    const table = chart?.tables.find((t) => t.id === target.tableId);
    if (!controller || !chart || !table) return false;
    const guests = partyOf(chart, householdId);
    const seats =
      target.seat === null
        ? (bestRun(table, chart, guests.length)?.seats ??
          partyChairs(table, chart, guests.length, 0))
        : partyChairs(table, chart, guests.length, target.seat);
    if (seats.length === 0) {
      deps.felt(false);
      deps.say(refusalMessage("table_full", guests.map(guestName).join(" and "), table.name));
      return false;
    }
    const ok = landed(await controller.seat(partyMoves(guests, table.id, seats)));
    if (!ok) return false;
    const left = guests.length - seats.length;
    if (left > 0) deps.say(`${deps.status()} ${leftoverWords(left)}`);
    return left === 0;
  }

  async function placeAt(choice: SeatPick, target: SeatTarget): Promise<boolean> {
    dropOffer();
    return isParty(choice)
      ? seatParty(choice.householdId, target)
      : seatGuest(choice.guestId, target);
  }

  async function place(target: SeatTarget, how: "pointer" | "touch" | "keyboard") {
    const choice = picked();
    if (!choice) return;
    if (how === "touch" && !sameTarget(armed(), target)) {
      setArmed(target);
      return;
    }
    setArmed(null);
    const done = await placeAt(choice, target);
    if (done) pick(null);
  }

  return {
    picked,
    pick,
    toggleParty(householdId: string) {
      const now = picked();
      pick(isParty(now) && now.householdId === householdId ? null : { householdId });
    },
    pickedParty: () => {
      const now = picked();
      return isParty(now) ? now.householdId : null;
    },
    cancelPick: () => pick(null),
    party,
    fitOf,
    preview,
    lit,
    armed,
    suggestions,
    aim(target: SeatTarget | null) {
      if (!sameTarget(target, aimed())) setAimed(target);
    },

    startDrag(guestId: string) {
      const chart = deps.chart();
      const guest = chart?.guests.find((g) => g.id === guestId);
      const together = picked();
      setDragged(
        guest && isParty(together) && guest.householdId === together.householdId
          ? together
          : { guestId },
      );
      setAimed(null);
    },
    dragOver(zone: string | null) {
      if (zone === null) return setAimed(null);
      const chair = readChairZone(zone);
      if (chair) return setAimed(chair);
      const chart = deps.chart();
      setAimed(chart?.tables.some((t) => t.id === zone) ? { tableId: zone, seat: null } : null);
    },
    async drop(zone: string | null, unseated: string): Promise<void> {
      const choice = dragged();
      setDragged(null);
      setAimed(null);
      if (!choice || zone === null) return;
      if (zone === unseated) {
        if (isParty(choice)) return;
        dropOffer();
        const controller = deps.loaded() ?? (await deps.controller());
        if (controller) landed(await controller.seatOne(choice.guestId, null));
        return;
      }
      const chair = readChairZone(zone);
      const target: SeatTarget = chair ?? { tableId: zone, seat: null };
      const done = await placeAt(choice, target);
      if (done && isParty(choice) && isParty(picked())) pick(null);
    },
    cancelDrag() {
      setDragged(null);
      setAimed(null);
    },

    place,
    async placeArmed() {
      const target = armed();
      if (target) await place(target, "pointer");
    },

    seatAt: (guestId: string, tableId: string, seat: number) =>
      placeAt({ guestId }, { tableId, seat }),
    async unseat(guestId: string) {
      dropOffer();
      const controller = deps.loaded() ?? (await deps.controller());
      if (controller) landed(await controller.seatOne(guestId, null));
    },
    askReplace: (guestId: string, tableId: string, seat: number) =>
      setAsk({ guestId, tableId, seat }),
    ask,
    async answer(yes: boolean) {
      const asked = ask();
      setAsk(null);
      if (!asked || !yes) return;
      const controller = deps.loaded() ?? (await deps.controller());
      const chart = deps.chart();
      if (!controller || !chart) return;
      const plan = dropMoves(chart, asked.guestId, { tableId: asked.tableId, seat: asked.seat });
      if (plan.moves.length === 0) return;
      const ok = landed(await controller.seat(plan.moves));
      if (ok) {
        pick(null);
        offerAfter(asked.guestId);
      }
    },

    offer,
    offerArmed,
    hotOffer: (on: boolean) => setOfferHot(on),
    dismissOffer: dropOffer,
    async takeOffer(how: "pointer" | "touch") {
      const shown = offer();
      if (!shown) return;
      if (how === "touch" && !offerArmed()) {
        setOfferArmed(true);
        return;
      }
      dropOffer();
      const controller = deps.loaded() ?? (await deps.controller());
      if (controller) landed(await controller.seat(shown.moves));
    },

    clear() {
      pick(null);
      setDragged(null);
      setAsk(null);
      dropOffer();
    },
  };
}

/** Seating guests on the floor, as {@link createSeatFloor} makes it. */
export type SeatFloor = ReturnType<typeof createSeatFloor>;
