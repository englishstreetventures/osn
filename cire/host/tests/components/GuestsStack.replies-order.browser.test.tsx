import { screen, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch, changeRows } = vi.hoisted(() => ({
  authFetch: vi.fn(),
  changeRows: {
    value: null as null | { markSeq: number; rows: { guestId: string; eventId: string | null }[] },
  },
}));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => changeRows.value,
  markRsvpChangesSeen: async () => {},
}));
vi.mock("../../src/lib/osn", () => ({
  CIRE_API_URL: "https://api.test",
  CIRE_WEB_URL: "https://guests.test",
  CIRE_MARKETING_URL: "https://cire.test",
}));
vi.mock("@cire/invite-frames", () => ({
  FRAMES: [{ id: "classic", name: "Classic", tier: "free" }],
  DEFAULT_FRAME_ID: "classic",
}));

import { filterRows, mergeRows, sortRows } from "../../src/lib/rsvp-filter";
import { applySavedReply } from "../../src/lib/rsvp-save";
import { __resetRsvpsCache } from "../../src/lib/rsvps-store";
import { RSVPS_300 } from "../test-support/guests-300";
import {
  everyFrame,
  expectPass,
  frames,
  rect,
  SIZES,
  useGuestsStack,
  viewBar,
} from "../test-support/guests-stack";
import {
  answerPuts,
  bringReply,
  BY_GUEST,
  chooseStatus,
  placeIn,
  EVENT,
  firstReplyReadAgain,
  flowEdges,
  flowing,
  movingGuest,
  nameIn,
  openRsvps,
  ORDER,
  orderBy,
  ORDERS,
  OTHER,
  repliedAs,
  replies,
  repliesStill,
  reply,
  replyButton,
  replyLine,
  ROW,
  searchbox,
  SORT_OF,
  viaHeldRead,
} from "../test-support/guests-stack-replies";
import { revealWhere } from "../test-support/reveal";

useGuestsStack("replies-order", authFetch);

const WITH_TABLE = [...SIZES, [1400, 800]] as const;

describe("the replies draw near the screen", () => {
  beforeEach(() => {
    __resetRsvpsCache();
    changeRows.value = null;
  });
  afterEach(() => {
    __resetRsvpsCache();
  });

  for (const [width, height] of WITH_TABLE) {
    for (const order of ORDERS) {
      it(`at ${width}: records a first reply ${order.name}, the page still and focus on the guest`, async () => {
        await openRsvps(width, height);
        answerPuts();
        await orderBy(order);
        const guest = movingGuest(order);
        const key = `${EVENT.id}/${guest.guestId}`;
        const drawnRow = () => document.querySelector<HTMLElement>(`[data-row-key="${key}"]`);
        const found = await revealWhere((r) => r.getAttribute("data-row-key") === key, ROW);
        window.scrollTo(0, scrollY + rect(found).top - replyLine() - 200);
        await repliesStill();
        const label = `rsvps first reply ${order.name} ${width}`;
        expectPass(
          `${label}: the guest is deep in the list`,
          scrollY > 2 * innerHeight,
          `${scrollY}`,
        );
        const name = nameIn(drawnRow()!);
        await chooseStatus(drawnRow()!, "attending");
        await frames(1);
        const y = scrollY;
        const scrolls = everyFrame(() => scrollY - y);
        screen.getByRole("button", { name: "Save reply" }).click();
        await vi.waitFor(() =>
          expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull(),
        );
        await repliesStill();
        const paged = scrolls();
        expectPass(
          `${label}: the page held on every frame of the save`,
          paged.every((m) => Math.abs(m) <= 1),
          [...new Set(paged)].join(", "),
        );
        const saved = drawnRow();
        expectPass(
          `${label}: focus is on the guest's reply, now Edit`,
          saved !== null &&
            document.activeElement === replyButton(saved) &&
            replyButton(saved).getAttribute("aria-label") === `Edit reply for ${name}`,
          `${document.activeElement?.getAttribute("aria-label")}`,
        );
        expectPass(
          `${label}: the guest is on screen, below the stack`,
          saved !== null && rect(saved).top >= replyLine() - 1 && rect(saved).bottom <= innerHeight,
          saved ? `${rect(saved).top}–${rect(saved).bottom}` : "not drawn",
        );

        await orderBy(BY_GUEST);
        await orderBy(order.name === "replied first" ? { ...order, heads: ["Status"] } : order);
        const after = applySavedReply(EVENT, {
          guestId: guest.guestId,
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          consentSource: "organiser_attested",
        })!;
        const want = sortRows(mergeRows(after), SORT_OF[order.name]).findIndex(
          (r) => r.guestId === guest.guestId,
        );
        const placed = await revealWhere((r) => r.getAttribute("data-row-key") === key, ROW);
        const position = placeIn(placed);
        expectPass(
          `${label}: a sort made after the save files the guest by their reply`,
          position === want,
          `at ${position}, wanted ${want}`,
        );
      });
    }
  }

  it("at 1280: holds the rows through the read a first reply's save makes when its answer cannot be folded in", async () => {
    const { paged, row } = await firstReplyReadAgain((guest) => ({
      events: [repliedAs(guest.guestId), ...RSVPS_300.events.slice(1)],
    }));
    expectPass(
      "rsvps save read: the page held on every frame",
      paged.every((m) => Math.abs(m) <= 1),
      [...new Set(paged)].join(", "),
    );
    expectPass(
      "rsvps save read: the guest is on screen with their reply, focus on it",
      row !== null &&
        row.textContent?.includes("Attending") === true &&
        rect(row).top >= replyLine() - 1 &&
        rect(row).bottom <= innerHeight &&
        document.activeElement === replyButton(row),
      row
        ? `${rect(row).top}–${rect(row).bottom} ${document.activeElement?.getAttribute("aria-label")}`
        : "not drawn",
    );
  });

  it("at 1280: draws the order afresh when the save's read brings a guest the list did not hold", async () => {
    const stranger = ORDER.findLast((r) => !r.responded)!.guestId;
    const readBack = (saved: string) => {
      const event = repliedAs(saved);
      const swapAt = event.unresponded.findIndex((g) => g.guestId === stranger);
      const arrival = {
        ...event.unresponded[swapAt]!,
        guestId: "gst_new_arrival",
        firstName: "Newly",
        lastName: "Arrived",
      };
      return { ...event, unresponded: event.unresponded.with(swapAt, arrival) };
    };
    const { guest } = await firstReplyReadAgain((saved) => ({
      events: [readBack(saved.guestId), ...RSVPS_300.events.slice(1)],
    }));
    const fresh = mergeRows(readBack(guest.guestId));
    for (const [id, what] of [
      ["gst_new_arrival", "the guest new to the page"],
      [guest.guestId, "the saved guest"],
    ] as const) {
      const key = `${EVENT.id}/${id}`;
      const placed = await revealWhere((r) => r.getAttribute("data-row-key") === key, ROW);
      const position = placeIn(placed);
      const want = fresh.findIndex((r) => r.guestId === id);
      expectPass(
        `rsvps save read, new guest: ${what} is where a fresh order puts them`,
        position === want,
        `at ${position}, wanted ${want}`,
      );
    }
  });

  it("at 1280: files a guest by the reply a fresh read brings, never by the order the cache drew", async () => {
    const guest = movingGuest(ORDERS[0]!);
    const after = applySavedReply(EVENT, {
      guestId: guest.guestId,
      status: "declined",
      dietary: "",
      dietaryPresets: [],
      consentSource: "guest",
    })!;
    const read = await viaHeldRead(1280, 800);
    read.release({ events: [after, ...RSVPS_300.events.slice(1)] });
    await vi.waitFor(() => {
      const dt = [...document.querySelectorAll("dt")].find((el) => el.textContent === "Declined");
      expect(dt?.nextElementSibling?.textContent).toBe(String(after.declined));
    });
    const key = `${EVENT.id}/${guest.guestId}`;
    const placed = await revealWhere((r) => r.getAttribute("data-row-key") === key, ROW);
    expect(placed.textContent).toContain("Declined");
    const want = mergeRows(after).findIndex((r) => r.guestId === guest.guestId);
    const position = placeIn(placed);
    expectPass(
      "rsvps fresh read: the guest files with the replies",
      position === want,
      `at ${position}, wanted ${want}`,
    );
  });

  for (const [width, height] of WITH_TABLE) {
    it(`at ${width}: brings a guest scrolled away back to the stack's foot in one move when its editor closes`, async () => {
      await openRsvps(width, height);
      const net = answerPuts();
      for (const how of ["Cancel", "Save reply"] as const) {
        const i = how === "Cancel" ? 80 : 90;
        const row = await bringReply(i, 100);
        replyButton(row).click();
        const button = await vi.waitFor(() => screen.getByRole("button", { name: how }));
        button.focus({ preventScroll: true });
        window.scrollBy(0, 3 * innerHeight);
        await repliesStill();
        await frames(1);
        const trail = everyFrame(() => scrollY);
        await userEvent.keyboard("{Enter}");
        await vi.waitFor(() => expect(screen.queryByRole("button", { name: how })).toBeNull());
        await repliesStill();
        const ys = trail();
        const moves = ys.slice(1).map((y, k) => y - ys[k]!);
        const oneWay = moves.every((m) => m <= 0.5) || moves.every((m) => m >= -0.5);
        expectPass(`rsvps ${how} away ${width}: the page makes one move`, oneWay, ys.join(", "));
        const back = reply(i)!;
        expectPass(
          `rsvps ${how} away ${width}: the guest ends at the stack's foot`,
          back !== null && Math.abs(rect(back).top - replyLine()) <= 1,
          `${back ? rect(back).top : "not drawn"} vs ${replyLine()}`,
        );
        expectPass(
          `rsvps ${how} away ${width}: focus is on the guest's reply`,
          back !== null && document.activeElement === replyButton(back),
          `${document.activeElement?.getAttribute("aria-label")}`,
        );
      }
      void net;
    });
  }

  it("at 390, with text a little over its usual size: moves the page once as an editor far down closes", async () => {
    document.documentElement.style.fontSize = "16.6px";
    onTestFinished(() => {
      document.documentElement.style.removeProperty("font-size");
    });
    await openRsvps(390, 844);
    answerPuts();
    for (const i of [80, 60, 95, 41, 120]) {
      const row = await bringReply(i, 100);
      replyButton(row).click();
      const button = await vi.waitFor(() => screen.getByRole("button", { name: "Cancel" }));
      button.focus({ preventScroll: true });
      window.scrollBy(0, 3 * innerHeight);
      await repliesStill();
      await frames(1);
      const trail = everyFrame(() => scrollY);
      await userEvent.keyboard("{Enter}");
      await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull());
      await repliesStill();
      const ys = trail();
      expectPass(
        `rsvps Cancel at 16.6px, guest ${i}: the page never goes back down`,
        ys.slice(1).every((y, k) => y - ys[k]! <= 0.5),
        ys.join(", "),
      );
    }
  });

  for (const [width, what, act, expected] of [
    [
      1280,
      "a search",
      async () => userEvent.fill(searchbox(), "Haddad"),
      filterRows(ORDER, "Haddad", "all"),
    ],
    [
      1280,
      "a reply filter",
      async () => userEvent.click(within(viewBar()).getByRole("radio", { name: /^Declined/ })),
      filterRows(ORDER, "", "declined"),
    ],
    [
      1400,
      "a sort",
      async () =>
        userEvent.click(
          within(document.querySelector("thead")!).getByRole("button", { name: /^Guest/ }),
        ),
      sortRows(ORDER, { key: "guest", direction: "ascending" }),
    ],
  ] as const) {
    it(`at ${width}: lands ${what} made deep at the stack's foot, first match first`, async () => {
      await openRsvps(width, 800);
      await bringReply(300, 40);
      await act();
      await repliesStill();
      const rows = replies();
      const allowed = new Set(expected.map((r) => `${EVENT.id}/${r.guestId}`));
      expectPass(
        `rsvps deep ${what}: every guest drawn matches`,
        rows.length > 0 && rows.every((r) => allowed.has(r.getAttribute("data-row-key")!)),
      );
      expectPass(
        `rsvps deep ${what}: the first guest drawn is the first match, at the stack's foot`,
        rows[0] !== undefined &&
          rows[0].getAttribute("data-row-key") === `${EVENT.id}/${expected[0]!.guestId}` &&
          Math.abs(rect(rows[0]).top - replyLine()) <= 1,
        `${rows[0]?.getAttribute("data-row-key")} at ${rows[0] ? rect(rows[0]).top : "-"} vs ${expected[0]!.guestId} at ${replyLine()}`,
      );
      expectPass(`rsvps deep ${what}: rows and spacers meet`, flowing(), flowEdges());
    });
  }

  it("at 1280: lands another event chosen deep at the stack's foot", async () => {
    await openRsvps(1280, 800);
    await bringReply(300, 40);
    await userEvent.click(
      within(viewBar()).getByRole("tab", { name: new RegExp(`^${OTHER.name}`) }),
    );
    await repliesStill();
    const first = replies()[0]!;
    const other = mergeRows(OTHER);
    expectPass(
      "rsvps deep event: the other event's first guest is drawn first, at the stack's foot",
      first.getAttribute("data-row-key") === `${OTHER.id}/${other[0]!.guestId}` &&
        Math.abs(rect(first).top - replyLine()) <= 1,
      `${first.getAttribute("data-row-key")} at ${rect(first).top}`,
    );
  });
});
