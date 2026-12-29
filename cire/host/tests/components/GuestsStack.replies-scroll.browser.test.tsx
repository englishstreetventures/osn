import { screen, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, userEvent } from "vitest/browser";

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

import { filterRows, mergeRows } from "../../src/lib/rsvp-filter";
import { __resetRsvpsCache } from "../../src/lib/rsvps-store";
import { RSVPS_300 } from "../test-support/guests-300";
import {
  accessibilityTree,
  type AXNode,
  everyFrame,
  expectPass,
  frames,
  panelTo,
  rect,
  SIZES,
  useGuestsStack,
  viewBar,
} from "../test-support/guests-stack";
import {
  answerPuts,
  bringReply,
  chooseStatus,
  editorAway,
  EVENT,
  indexOf,
  nameIn,
  openRsvps,
  ORDER,
  OTHER,
  replies,
  repliesStill,
  reply,
  replyButton,
  replyLine,
  ROW,
  scrollRepliesUp,
  searchbox,
  spacers,
  steadyBy,
  viaHeldRead,
} from "../test-support/guests-stack-replies";
import { everyDrawn, rangeTotal, revealWhere } from "../test-support/reveal";

useGuestsStack("replies-scroll", authFetch);

const WITH_TABLE = [...SIZES, [1400, 800]] as const;

describe("the replies draw near the screen", () => {
  beforeEach(() => {
    __resetRsvpsCache();
    changeRows.value = null;
  });
  afterEach(() => {
    __resetRsvpsCache();
  });

  it("at 1280: measures another event's guests afresh, so nothing jumps there", async () => {
    await openRsvps(1280, 800);
    await everyDrawn(() => {}, ROW);
    window.scrollTo(0, 0);
    await repliesStill();
    await userEvent.click(
      within(viewBar()).getByRole("tab", { name: new RegExp(`^${OTHER.name}`) }),
    );
    await repliesStill();
    const moved = await scrollRepliesUp();
    expectPass(
      "rsvps other event: the guest at the stack's foot moved by the window's height, every frame",
      steadyBy(moved, 1),
      moved.join(", "),
    );
  });

  for (const [width, height] of WITH_TABLE) {
    it(`at ${width}: does not jump as the page scrolls up three windows from the end, focus held, searched too`, async () => {
      await openRsvps(width, height);
      await everyDrawn(() => {}, ROW);
      const far = await scrollRepliesUp(3);
      expectPass(
        `rsvps scroll up ${width}: the focused guest moved by three windows' height, every frame`,
        steadyBy(far, 3),
        far.join(", "),
      );
      window.scrollTo(0, 0);
      await repliesStill();
      await userEvent.fill(searchbox(), "o");
      await repliesStill();
      const searched = await scrollRepliesUp(3);
      expectPass(
        `rsvps scroll up ${width}, searched: the focused guest moved by three windows' height, every frame`,
        steadyBy(searched, 3),
        searched.join(", "),
      );
    });
  }

  it("at 1280: marks a guest far down New, and scrolls up past guests marked after they were measured, without a jump", async () => {
    const far = ORDER[400]!;
    const nearEnd = ORDER.slice(ORDER.length - 30, ORDER.length - 25);
    const read = await viaHeldRead(1280, 800, () => {
      changeRows.value = {
        markSeq: 3,
        rows: [far, ...nearEnd].map((r) => ({ guestId: r.guestId, eventId: EVENT.id })),
      };
    });
    await everyDrawn(() => {}, ROW);
    window.scrollTo(0, 0);
    await repliesStill();
    read.release();
    await vi.waitFor(() =>
      expect(
        within(viewBar()).getByRole("tab", { name: /changed since you last looked/ }),
      ).toBeTruthy(),
    );
    expectPass("rsvps new: the event's tab says it holds changes", true);
    const row = await revealWhere(
      (r) => r.getAttribute("data-row-key") === `${EVENT.id}/${far.guestId}`,
      ROW,
    );
    expectPass(
      "rsvps new: the far guest's meta line reads New",
      row.querySelector("[data-meta]")?.textContent?.includes("New") === true,
    );
    const moved = await scrollRepliesUp(3);
    expectPass(
      "rsvps new: scrolling up past guests marked New moves the focused guest by three windows, every frame",
      steadyBy(moved, 3),
      moved.join(", "),
    );
  });

  it("at 1280: draws every guest for print, in the page's flow, none over another", async () => {
    await openRsvps(1280, 800);
    await commands.emulateMedia({ media: "print" });
    try {
      window.dispatchEvent(new Event("beforeprint"));
      await frames();
      const rows = replies();
      expectPass(
        "rsvps print: every guest is drawn",
        rows.length === ORDER.length,
        `${rows.length}`,
      );
      expectPass(
        "rsvps print: no spacer is drawn",
        spacers().every((s) => rect(s).height === 0 || getComputedStyle(s).display === "none"),
      );
      expectPass(
        "rsvps print: each guest starts where the one before ends",
        rows.slice(1).every((r, i) => Math.abs(rect(r).top - rect(rows[i]!).bottom) <= 1),
      );
      expectPass(
        "rsvps print: the sidebar is not on the paper",
        document.querySelector("[data-rail]")?.getClientRects().length === 0,
      );
    } finally {
      window.dispatchEvent(new Event("afterprint"));
      await commands.emulateMedia({ media: null });
    }
    await repliesStill();
    expectPass(
      "rsvps print: a screen's worth again after",
      replies().length <= 40,
      `${replies().length}`,
    );
  });

  it("at 700: names the guests drawn and how many there are, the editor not counted", async () => {
    await openRsvps(700, 800);
    const line = () => screen.getByText(/^Showing guests /);
    const read = () => {
      const m = /^Showing guests (\d+)–(\d+) of (\d+); scroll or Tab for more$/.exec(
        line().textContent?.trim() ?? "",
      );
      return m ? { first: Number(m[1]), last: Number(m[2]), of: Number(m[3]) } : null;
    };
    const check = (label: string) => {
      const got = read();
      const drawnNow = new Set(replies().map(indexOf));
      const foot = replyLine();
      const onScreen = replies().find((r) => rect(r).bottom > foot + 1) ?? replies()[0]!;
      let low = indexOf(onScreen);
      let high = low;
      while (drawnNow.has(low - 1)) low -= 1;
      while (drawnNow.has(high + 1)) high += 1;
      const numbers = [low, high];
      expectPass(
        `rsvps range ${label}: names the guests drawn, of all of them`,
        got !== null &&
          got.of === ORDER.length &&
          got.first === Math.min(...numbers) + 1 &&
          got.last === Math.max(...numbers) + 1,
        `${line().textContent} for ${Math.min(...numbers)}–${Math.max(...numbers)}`,
      );
      return got;
    };
    const top = check("at the top");
    expectPass(
      "rsvps range: is read in place, not announced",
      line().closest("[aria-live], [role=status], [role=alert]") === null,
    );
    const row = await bringReply(10, 60);
    replyButton(row).click();
    await vi.waitFor(() =>
      expect(row.contains(screen.getByRole("button", { name: "Save reply" }))).toBe(true),
    );
    check("with the editor open");
    await bringReply(40, 0);
    const later = check("past the open editor");
    expectPass("rsvps range: changes as the page scrolls", later?.first !== top?.first);
  });

  it("at 1280: keeps the open editor and what was typed as the panel goes narrow", async () => {
    await openRsvps(1280, 800);
    const row = await bringReply(120, 100);
    replyButton(row).click();
    const notes = await vi.waitFor(() => screen.getByRole("textbox", { name: "Anything else" }));
    await userEvent.type(notes, "No onions");
    await panelTo(44 * 16);
    await repliesStill();
    const laidOut = document.documentElement.scrollHeight;
    expectPass(
      "rsvps narrow editor: the stacked replies are drawn",
      document.querySelector("tbody") === null,
    );
    const now = screen.queryByRole<HTMLTextAreaElement>("textbox", { name: "Anything else" });
    expectPass(
      "rsvps narrow editor: the editor is open in its guest's block, with what was typed",
      now !== null && now.value.endsWith("No onions") && now.closest(ROW) !== null,
    );
    await everyDrawn(() => {}, ROW);
    const after = document.documentElement.scrollHeight;
    expectPass(
      "rsvps narrow editor: within 2% of the length once every guest is measured",
      Math.abs(after - laidOut) / after < 0.02,
      `${laidOut} vs ${after}`,
    );
  });

  it("at 700: holds the page as a reply editor opens just after a wheel up", async () => {
    await openRsvps(700, 800);
    const row = await bringReply(200, 300);
    window.scrollBy(0, -innerHeight / 2);
    await frames(2);
    const target = reply(200) ?? row;
    await frames(1);
    const top = rect(target).top;
    const moved = everyFrame(() => rect(target).top - top);
    replyButton(target).click();
    await frames(13);
    const trail = moved();
    expectPass(
      "rsvps open after wheel: the guest holds within 2px on every frame",
      trail.every((m) => Math.abs(m) <= 2),
      trail.join(", "),
    );
  });

  for (const [width, height] of [
    [700, 800],
    [390, 844],
  ] as const) {
    it(`at ${width}: holds the reader's guest when an editor far above moves or a read closes it`, async () => {
      const read = await viaHeldRead(width, height);
      const above = await bringReply(20, 100);
      replyButton(above).click();
      await vi.waitFor(() =>
        expect(screen.getByRole("button", { name: "Save reply" })).toBeTruthy(),
      );
      const reader = await bringReply(60, 100);
      await frames(1);
      const top = rect(reader).top;
      const held = everyFrame(() => rect(reader).top - top);
      replyButton(reader).click();
      await frames(13);
      const trail = held();
      expectPass(
        `rsvps editor moves ${width}: the reader's guest holds on every frame as the editor moves to it`,
        trail.every((m) => Math.abs(m) <= 1),
        trail.join(", "),
      );
      const later = await bringReply(100, 100);
      await frames(1);
      const top2 = rect(later).top;
      const held2 = everyFrame(() => rect(later).top - top2);
      const gone = ORDER[60]!.guestId;
      const without = structuredClone(RSVPS_300);
      const changed = without.events[0]!;
      changed.guests = changed.guests.filter((g) => g.guestId !== gone);
      changed.unresponded = changed.unresponded.filter((g) => g.guestId !== gone);
      read.release(without);
      await vi.waitFor(() =>
        expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull(),
      );
      await frames(13);
      const trail2 = held2();
      expectPass(
        `rsvps editor closed by a read ${width}: the reader's guest holds on every frame`,
        trail2.every((m) => Math.abs(m) <= 1),
        trail2.join(", "),
      );
    });
  }

  it("at 1400: numbers each guest's row for a screen reader, the same with a form open", async () => {
    await openRsvps(1400, 800);
    const table = document.querySelector("table")!;
    const count = () => Number(table.getAttribute("aria-rowcount"));
    const indexAttr = (row: Element) => Number(row.getAttribute("aria-rowindex"));
    expectPass(
      "rsvps rows: the table counts the head row and every guest",
      count() === ORDER.length + 1,
      `${count()}`,
    );
    const mid = await bringReply(150, 100);
    expectPass(
      "rsvps rows: a guest's row is its number plus the head row",
      indexAttr(mid) === 152,
      `${indexAttr(mid)}`,
    );
    replyButton(reply(100) ?? (await bringReply(100, 100))).click();
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Save reply" })).toBeTruthy());
    expectPass("rsvps rows: an open form adds no row", count() === ORDER.length + 1, `${count()}`);
    expectPass(
      "rsvps rows: the guest after the open one keeps their number",
      indexAttr(reply(101)!) === 103,
      `${indexAttr(reply(101)!)}`,
    );
    window.scrollTo(0, document.documentElement.scrollHeight);
    await repliesStill();
    const last = reply(ORDER.length - 1)!;
    expectPass(
      "rsvps rows: the last guest's row is the last row",
      indexAttr(last) === count(),
      `${indexAttr(last)} of ${count()}`,
    );
  });

  it("at 390: numbers each guest's block in the set", async () => {
    await openRsvps(390, 844);
    const list = document.querySelector("ul[aria-label^='Replies']")!;
    expectPass("rsvps blocks: the list keeps its list role", list.getAttribute("role") === "list");
    const mid = await bringReply(150, 100);
    expectPass(
      "rsvps blocks: a guest's block says where it is in the set",
      mid.getAttribute("aria-posinset") === "151" &&
        mid.getAttribute("aria-setsize") === String(ORDER.length),
      `${mid.getAttribute("aria-posinset")} of ${mid.getAttribute("aria-setsize")}`,
    );
  });

  it("at 1280: under No reply, gives focus to the next guest's reply after a save, and none after a wheel", async () => {
    await openRsvps(1280, 800);
    const net = answerPuts();
    await userEvent.click(within(viewBar()).getByRole("radio", { name: /^No reply/ }));
    await repliesStill();
    const none = ORDER.filter((r) => r.status === "none");
    const noReply = (n: number) =>
      document.querySelector<HTMLElement>(`[data-row-key="${EVENT.id}/${none[n]!.guestId}"]`);
    const row = await revealWhere(
      (r) => r.getAttribute("data-row-key") === `${EVENT.id}/${none[30]!.guestId}`,
      ROW,
    );
    window.scrollTo(0, scrollY + rect(row).top - replyLine() - 100);
    await repliesStill();
    const reader = noReply(28)!;
    await chooseStatus(noReply(30)!, "declined");
    await frames(1);
    const top = rect(reader).top;
    const held = everyFrame(() => rect(reader).top - top);
    screen.getByRole("button", { name: "Save reply" }).click();
    await vi.waitFor(() => expect(noReply(30)).toBeNull());
    await repliesStill();
    const trail = held();
    expectPass(
      "rsvps no reply: focus goes to the next guest's reply",
      noReply(31) !== null && document.activeElement === replyButton(noReply(31)!),
      `${document.activeElement?.getAttribute("aria-label")}`,
    );
    expectPass(
      "rsvps no reply: the page holds on every frame",
      trail.every((m) => Math.abs(m) <= 1),
      trail.join(", "),
    );
    await chooseStatus(noReply(31)!, "declined");
    const release = net.holdNext();
    screen.getByRole("button", { name: "Save reply" }).click();
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: 40, bubbles: true }));
    release();
    await vi.waitFor(() => expect(noReply(31)).toBeNull());
    await repliesStill();
    expectPass(
      "rsvps no reply: a wheel before the save lands leaves focus off every reply",
      document.activeElement?.matches("[aria-label*=' reply for ']") !== true,
      `${document.activeElement?.getAttribute("aria-label")}`,
    );
  });

  it("at 1280: under No reply, gives focus to the guest now last after the last one is saved", async () => {
    await openRsvps(1280, 800);
    answerPuts();
    await userEvent.click(within(viewBar()).getByRole("radio", { name: /^No reply/ }));
    await repliesStill();
    const none = ORDER.filter((r) => r.status === "none");
    const noReply = (n: number) =>
      document.querySelector<HTMLElement>(`[data-row-key="${EVENT.id}/${none[n]!.guestId}"]`);
    const last = none.length - 1;
    window.scrollTo(0, document.documentElement.scrollHeight);
    await repliesStill();
    await chooseStatus(noReply(last)!, "declined");
    screen.getByRole("button", { name: "Save reply" }).click();
    await vi.waitFor(() => expect(noReply(last)).toBeNull());
    await repliesStill();
    expectPass(
      "rsvps no reply, last saved: focus goes to the reply of the guest now last",
      noReply(last - 1) !== null && document.activeElement === replyButton(noReply(last - 1)!),
      `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
    );
  });

  it("at 1280: under No reply, gives focus to the search box when the save leaves no guest", async () => {
    await openRsvps(1280, 800);
    answerPuts();
    const words = (r: (typeof ORDER)[number]) => `${r.firstName} ${r.lastName} ${r.familyCode}`;
    const only = ORDER.find(
      (r) => r.status === "none" && filterRows(ORDER, words(r), "all").length === 1,
    )!;
    await userEvent.fill(searchbox(), words(only));
    await userEvent.click(within(viewBar()).getByRole("radio", { name: /^No reply/ }));
    await vi.waitFor(() => expect(replies().map(indexOf)).toEqual([ORDER.indexOf(only)]));
    await chooseStatus(replies()[0]!, "declined");
    screen.getByRole("button", { name: "Save reply" }).click();
    await vi.waitFor(() => expect(screen.getByText("No guests match this filter.")).toBeTruthy());
    await frames();
    expectPass(
      "rsvps no reply, none left: focus goes to the search box",
      document.activeElement === searchbox(),
      `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
    );
  });

  it.each([
    [1280, 744],
    [1280, 800],
    [1280, 856],
    [1280, 912],
    [1400, 800],
    [390, 844],
  ])(
    "at %i by %i: leaves focus in the search box, and the page still, when the host types there before a save made away lands",
    async (width, height) => {
      await openRsvps(width, height);
      const net = answerPuts();
      await editorAway(90, "Save reply");
      const release = net.holdNext();
      const sentPut = net.nextPut();
      await userEvent.keyboard("{Enter}");
      await sentPut;
      searchbox().focus({ preventScroll: true });
      await userEvent.keyboard("{ArrowRight}");
      await frames(1);
      const line = replyLine();
      const reader = replies().find((r) => rect(r).bottom > line + 1)!;
      const top = rect(reader).top;
      const held = everyFrame(() => rect(reader).top - top);
      release();
      await vi.waitFor(() =>
        expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull(),
      );
      await repliesStill();
      const trail = held();
      expectPass(
        "rsvps typed before the save landed: focus stays in the search box",
        document.activeElement === searchbox(),
        `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
      );
      expectPass(
        "rsvps typed before the save landed: the guest the host reads holds on every frame",
        trail.length >= 12 && trail.every((m) => Math.abs(m) <= 1),
        trail.join(", "),
      );
    },
  );

  it("at 1280: leaves focus and the page where the host took them when they wheel as a save brings its guest back", async () => {
    await openRsvps(1280, 800);
    answerPuts();
    const save = await editorAway(90, "Save reply");
    save.click();
    const back = () => {
      const row = reply(90);
      return row !== null && rect(row).top >= replyLine() - 1 && rect(row).bottom <= innerHeight;
    };
    for (let i = 0; i < 120 && !back(); i += 1) await frames(1);
    expectPass("rsvps wheel on the return: the guest is brought back on screen", back());
    document.documentElement.dispatchEvent(
      new WheelEvent("wheel", { deltaY: -100, bubbles: true }),
    );
    window.scrollBy(0, -100);
    const row = reply(90)!;
    const top = rect(row).top;
    await repliesStill();
    expectPass(
      "rsvps wheel on the return: focus goes to no reply",
      document.activeElement?.matches("[aria-label*=' reply for ']") !== true,
      `${document.activeElement?.getAttribute("aria-label")}`,
    );
    const now = reply(90);
    expectPass(
      "rsvps wheel on the return: the page stays where the host took it",
      now !== null && Math.abs(rect(now).top - top) <= 1,
      `${now ? rect(now).top : "not drawn"} vs ${top}`,
    );
  });

  it("at 1280: gives focus back to the guest's reply after a save the replies are read again for, the page still", async () => {
    await openRsvps(1280, 800);
    const i = 150;
    const was = ORDER[i]!;
    const status = was.status === "declined" ? "attending" : "declined";
    const stored = structuredClone(RSVPS_300);
    const event = stored.events[0]!;
    const replied = event.guests.find((g) => g.guestId === was.guestId);
    if (replied) replied.status = status;
    else {
      const silent = event.unresponded.find((g) => g.guestId === was.guestId)!;
      event.unresponded = event.unresponded.filter((g) => g !== silent);
      event.guests.push({
        ...silent,
        status,
        dietary: "",
        dietaryPresets: [],
        consentSource: "organiser_attested",
      });
    }
    const routed = authFetch.getMockImplementation()!;
    let landed = false;
    authFetch.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const path = String(input).split("?")[0]!;
      if (landed && path.endsWith("/rsvps") && (init?.method ?? "GET") === "GET") {
        return new Response(JSON.stringify(stored), { status: 200 });
      }
      return routed(input, init);
    });
    const net = answerPuts("nothing");
    const row = await bringReply(i, 200);
    const name = nameIn(row);
    await chooseStatus(row, status);
    const getsBefore = net.gets();
    landed = true;
    await frames(1);
    const y = scrollY;
    const scrolls = everyFrame(() => scrollY - y);
    screen.getByRole("button", { name: "Save reply" }).click();
    const word = status === "declined" ? "Declined" : "Attending";
    await vi.waitFor(() => expect(reply(i)?.textContent).toContain(word));
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull());
    await repliesStill();
    const paged = scrolls();
    const saved = reply(i)!;
    expectPass(
      "rsvps read again: Save gives focus to the guest's reply",
      document.activeElement === replyButton(saved) &&
        replyButton(saved).getAttribute("aria-label") === `Edit reply for ${name}`,
      `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
    );
    expectPass(
      "rsvps read again: the saved guest shows the reply read back",
      saved.textContent?.includes(word) === true,
    );
    expectPass(
      "rsvps read again: the page held on every frame of the save",
      paged.every((m) => Math.abs(m) <= 1),
      paged.join(", "),
    );
    expectPass(
      "rsvps read again: one PUT and one read of the replies",
      net.puts.length === 1 && net.gets() === getsBefore + 1,
      `${net.puts.length} PUT, ${net.gets() - getsBefore} GET`,
    );
  });

  for (const [width, height] of WITH_TABLE) {
    it(`at ${width}: holds the reader's guest when a read puts in a guest far above`, async () => {
      const read = await viaHeldRead(width, height);
      const reader = await bringReply(100);
      await frames(1);
      const top = rect(reader).top;
      const held = everyFrame(() => rect(reader).top - top);
      const added = structuredClone(RSVPS_300);
      const event = added.events[0]!;
      event.guests.splice(5, 0, { ...event.guests[5]!, guestId: "g_read_in", firstName: "Read" });
      expectPass(
        `rsvps read adds ${width}: the new guest is fifth from the top`,
        mergeRows(event)[5]?.guestId === "g_read_in",
      );
      read.release(added);
      await vi.waitFor(() => expect(rangeTotal()).toBe(ORDER.length + 1));
      await frames(13);
      const trail = held();
      expectPass(
        `rsvps read adds ${width}: the reader's guest holds on every frame`,
        trail.length >= 13 && trail.every((m) => Math.abs(m) <= 1),
        trail.join(", "),
      );
    });
  }

  it("at 1400: shows a screen reader the head row and each guest drawn, and no spacer", async () => {
    await openRsvps(1400, 800);
    await bringReply(150, 200);
    expectPass("rsvps ax: both spacers are drawn mid-list", spacers().length === 2);
    const nodes = await accessibilityTree();
    const byId = new Map(nodes.map((n) => [n.nodeId, n]));
    const tables = nodes.filter((n) => !n.ignored && n.role?.value === "table");
    expectPass("rsvps ax: one table", tables.length === 1, `${tables.length}`);
    const rows: AXNode[] = [];
    const walk = (n: AXNode) => {
      if (!n.ignored && n.role?.value === "row") rows.push(n);
      for (const id of n.childIds ?? []) {
        const child = byId.get(id);
        if (child) walk(child);
      }
    };
    walk(tables[0]!);
    expectPass(
      "rsvps ax: a row for the head and each guest drawn, none for a spacer",
      rows.length === replies().length + 1,
      `${rows.length} rows for ${replies().length} guests`,
    );
    const words = (n: AXNode): string =>
      [
        n.ignored ? "" : (n.name?.value ?? "").trim(),
        ...(n.childIds ?? []).map((id) => {
          const child = byId.get(id);
          return child ? words(child) : "";
        }),
      ]
        .filter(Boolean)
        .join(" ");
    const empty = rows.filter((r) => words(r) === "");
    expectPass(
      "rsvps ax: every row holds words",
      empty.length === 0,
      `${empty.length} of ${rows.length} rows hold none`,
    );
  });
});
