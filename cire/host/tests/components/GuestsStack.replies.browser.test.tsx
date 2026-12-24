import { screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

import { __resetRsvpsCache } from "../../src/lib/rsvps-store";
import {
  cssPx,
  everyFrame,
  expectPass,
  frames,
  onTop,
  rect,
  SIZES,
  useGuestsStack,
  viewBar,
  virtual,
} from "../test-support/guests-stack";
import {
  answerPuts,
  box,
  bringReply,
  chooseStatus,
  compactNow,
  editorRow,
  flowEdges,
  flowing,
  indexOf,
  keyOf,
  nameIn,
  openRsvps,
  ORDER,
  replies,
  repliesStill,
  reply,
  replyButton,
  replyLine,
  ROW,
  searchbox,
  spacers,
  viaHeldRead,
} from "../test-support/guests-stack-replies";
import { everyDrawn } from "../test-support/reveal";

useGuestsStack("replies", authFetch);

describe("the replies draw near the screen", () => {
  beforeEach(() => {
    __resetRsvpsCache();
    changeRows.value = null;
  });
  afterEach(() => {
    __resetRsvpsCache();
  });

  for (const [label, width, height, canEdit] of [
    ["1280, editor", 1280, 800, true],
    ["1280, viewer", 1280, 800, false],
    ["390", 390, 844, true],
  ] as const) {
    it(`at ${label}: draws a screen's worth of the replies, with the editor open too`, async () => {
      await openRsvps(width, height, canEdit);
      const elements = () => box().querySelectorAll("*").length;
      virtual[`rsvps ${label}`] = { households: replies().length, nodes: elements() };
      expectPass(
        `rsvps near ${label}: the page is as long as the whole list`,
        document.documentElement.scrollHeight > 10 * innerHeight,
      );
      const check = (when: string) => {
        expectPass(
          `rsvps near ${label} ${when}: at most 40 guests are drawn`,
          replies().length > 2 && replies().length <= 40,
          `${replies().length}`,
        );
        expectPass(
          `rsvps near ${label} ${when}: fewer than 1,200 elements are drawn`,
          elements() < 1200,
          `${elements()}`,
        );
      };
      check("at first");
      if (!canEdit) return;
      replyButton(replies()[2]!).click();
      await vi.waitFor(() =>
        expect(screen.getByRole("button", { name: "Save reply" })).toBeTruthy(),
      );
      await repliesStill();
      check("with the editor open");
    });
  }

  for (const [width, height] of SIZES) {
    it(`at ${width}: lays the replies edge to edge, each spacer the size of the rows it stands for`, async () => {
      await openRsvps(width, height);
      const heights = new Map<string, number>();
      await everyDrawn((row) => {
        heights.set(row.getAttribute("data-row-key")!, rect(row).height);
      }, ROW);
      expectPass(
        `rsvps flow ${width}: every guest was drawn on the way down`,
        heights.size === ORDER.length,
        `${heights.size} of ${ORDER.length}`,
      );
      const before = (i: number) =>
        ORDER.slice(0, i).reduce((sum, _, j) => sum + (heights.get(keyOf(j)) ?? Number.NaN), 0);
      const total = before(ORDER.length);
      const start = () => rect(box().firstElementChild!).top;
      const end = () => rect(box().lastElementChild!).bottom;
      for (const [where, y] of [
        ["top", 0],
        ["half", document.documentElement.scrollHeight / 2],
        ["end", document.documentElement.scrollHeight],
      ] as const) {
        window.scrollTo(0, y);
        await repliesStill();
        expectPass(`rsvps flow ${width} ${where}: rows and spacers meet`, flowing(), flowEdges());
        const foot = replyLine();
        const covered = spacers().every(
          (s) =>
            rect(s).bottom <= Math.max(foot, rect(box()).top) + 1 || rect(s).top >= innerHeight - 1,
        );
        expectPass(
          `rsvps flow ${width} ${where}: no spacer shows in the window`,
          covered,
          flowEdges(),
        );
        const first = replies()[0]!;
        const i = indexOf(first);
        expectPass(
          `rsvps flow ${width} ${where}: the first guest drawn sits as far down as the guests before it are tall`,
          Math.abs(rect(first).top - start() - before(i)) <= 1,
          `${rect(first).top - start()} vs ${before(i)} (guest ${i})`,
        );
        expectPass(
          `rsvps flow ${width} ${where}: the box is as tall as every guest`,
          Math.abs(end() - start() - total) <= 1,
          `${end() - start()} vs ${total}`,
        );
      }
    });

    it(`at ${width}: draws the last guest on screen at the end, nothing after it`, async () => {
      await openRsvps(width, height);
      window.scrollTo(0, document.documentElement.scrollHeight);
      await repliesStill();
      const last = reply(ORDER.length - 1);
      expectPass(`rsvps end ${width}: the last guest is drawn`, last !== null);
      expectPass(
        `rsvps end ${width}: the last guest is on screen`,
        last !== null && rect(last).bottom <= innerHeight + 1 && rect(last).top >= replyLine() - 1,
      );
      expectPass(
        `rsvps end ${width}: nothing is drawn after the last guest`,
        last?.nextElementSibling === null,
        `${last?.nextElementSibling?.outerHTML.slice(0, 80)}`,
      );
      if (width !== 1280) return;
      const th = document.querySelector<HTMLElement>("thead th")!;
      expectPass(
        "rsvps end 1280: the head row holds at the view bar's foot, painted",
        Math.abs(rect(th).top - rect(viewBar()).bottom) <= 1 && onTop(th),
      );
      const head = rect(document.querySelector("thead tr")!).height;
      const token = cssPx("var(--rsvp-head-h)");
      expectPass(
        "rsvps end 1280: the head row is --rsvp-head-h tall",
        token > 0 && Math.abs(head - token) <= 0.5,
        `${head} vs ${token}`,
      );
    });

    it(`at ${width}: is as long before its guests are measured as after`, async () => {
      await openRsvps(width, height);
      const laidOut = document.documentElement.scrollHeight;
      await everyDrawn(() => {}, ROW);
      const after = document.documentElement.scrollHeight;
      expectPass(
        `rsvps length ${width}: within 3% of the length once every guest is measured`,
        Math.abs(after - laidOut) / after < 0.03,
        `${laidOut} vs ${after}`,
      );
    });

    // DEFER: bounded until englishstreetventures/osn#3077 lands.
    it(`at ${width}, in a window 56px shorter: is as long before as after, within 2%`, async () => {
      await openRsvps(width, height - 56);
      const laidOut = document.documentElement.scrollHeight;
      await everyDrawn(() => {}, ROW);
      const after = document.documentElement.scrollHeight;
      expectPass(
        `rsvps length ${width}, shorter window: within 2% of the length once every guest is measured`,
        Math.abs(after - laidOut) / after < 0.02,
        `${laidOut} vs ${after}`,
      );
    });
  }

  it("at 1280: keeps each column its share of the table, top to end and after a search", async () => {
    await openRsvps(1280, 800);
    const shares = () => {
      const table = rect(document.querySelector("table")!).width;
      return [...document.querySelectorAll("thead th")]
        .map((th) => (rect(th).width / table).toFixed(3))
        .join();
    };
    const top = shares();
    for (const y of [
      document.documentElement.scrollHeight / 2,
      document.documentElement.scrollHeight,
    ]) {
      window.scrollTo(0, y);
      await repliesStill();
      expectPass(
        "rsvps columns: hold as the page scrolls",
        shares() === top,
        `${shares()} vs ${top}`,
      );
    }
    await userEvent.fill(searchbox(), "Wolfeschlegelsteinhausenbergerdorff");
    await repliesStill();
    expectPass("rsvps columns: hold after a search", shares() === top, `${shares()} vs ${top}`);
  });

  it("at 1280: keeps focus on a reply button whose guest scrolls away", async () => {
    await openRsvps(1280, 800);
    const row = await bringReply(150, 200);
    const button = replyButton(row);
    button.focus({ preventScroll: true });
    window.scrollBy(0, 4 * innerHeight);
    await repliesStill();
    expectPass(
      "rsvps focus: the reply button keeps focus four screens away",
      document.activeElement === button && button.isConnected,
    );
  });

  for (const [width, height] of SIZES) {
    it(`at ${width}: Tab and Shift+Tab walk on past the guests drawn`, async () => {
      await openRsvps(width, height);
      await bringReply(150);
      const drawnNow = replies().map(indexOf);
      const lastIndex = Math.max(...drawnNow);
      replyButton(reply(lastIndex)!).focus({ preventScroll: true });
      await frames();
      expectPass(`rsvps tab ${width}: focus draws the next guest`, reply(lastIndex + 1) !== null);
      await userEvent.keyboard("{Tab}");
      await frames();
      expectPass(
        `rsvps tab ${width}: Tab lands on the next guest's reply`,
        document.activeElement === (reply(lastIndex + 1) && replyButton(reply(lastIndex + 1)!)),
        `${document.activeElement?.getAttribute("aria-label")}`,
      );
      await bringReply(300);
      const firstIndex = Math.min(...replies().map(indexOf));
      replyButton(reply(firstIndex)!).focus({ preventScroll: true });
      await frames();
      expectPass(
        `rsvps shift-tab ${width}: focus draws the guest before`,
        reply(firstIndex - 1) !== null,
      );
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await frames();
      expectPass(
        `rsvps shift-tab ${width}: Shift+Tab lands on the guest before's reply`,
        document.activeElement === (reply(firstIndex - 1) && replyButton(reply(firstIndex - 1)!)),
        `${document.activeElement?.getAttribute("aria-label")}`,
      );
      await bringReply(150);
      replyButton(reply(150)!).focus({ preventScroll: true });
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await frames(2);
      const ring = rect(document.activeElement!).top - 4;
      expectPass(
        `rsvps shift-tab ${width}: the focused reply's ring is below the stuck stack`,
        ring >= replyLine() - 0.5,
        `${ring} vs ${replyLine()}`,
      );
    });
  }

  for (const [width, height] of SIZES) {
    it(`at ${width}: opens the reply editor under its guest, the page still`, async () => {
      await openRsvps(width, height);
      const row = await bringReply(100, 120);
      await frames(1);
      const top = rect(row).top;
      const y = scrollY;
      const tops = everyFrame(() => rect(row).top - top);
      const scrolls = everyFrame(() => scrollY - y);
      replyButton(row).click();
      await frames(13);
      const moved = tops();
      const paged = scrolls();
      expectPass(
        `rsvps open ${width}: the guest and the page hold on every frame`,
        moved.every((m) => Math.abs(m) <= 1) && paged.every((m) => Math.abs(m) <= 1),
        `${moved.join(", ")} / ${paged.join(", ")}`,
      );
      const form = screen.getByRole("button", { name: "Save reply" }).closest("form")!;
      const next = reply(101)!;
      if (compactNow()) {
        expectPass(`rsvps open ${width}: the editor is in the guest's block`, row.contains(form));
        expectPass(
          `rsvps open ${width}: the next guest starts at the block's foot`,
          Math.abs(rect(next).top - rect(row).bottom) <= 1,
        );
      } else {
        const editor = editorRow()!;
        expectPass(
          `rsvps open ${width}: the editor's row is directly under the guest`,
          editor !== null &&
            editor.contains(form) &&
            Math.abs(rect(editor).top - rect(row).bottom) <= 1,
        );
        expectPass(
          `rsvps open ${width}: the next guest starts at the editor's foot`,
          editor !== null && Math.abs(rect(next).top - rect(editor).bottom) <= 1,
        );
      }
    });
  }

  it("at 1280: keeps the open editor, and what was typed, wherever the page goes", async () => {
    await openRsvps(1280, 800);
    const row = await bringReply(120, 100);
    replyButton(row).click();
    const notes = await vi.waitFor(() => screen.getByRole("textbox", { name: "Anything else" }));
    await userEvent.type(notes, "No onions");
    const form = notes.closest("form")!;
    searchbox().focus({ preventScroll: true });
    window.scrollBy(0, 10 * innerHeight);
    await repliesStill();
    window.scrollBy(0, -10 * innerHeight);
    await repliesStill();
    expectPass(
      "rsvps editor kept: the same form, with what was typed",
      form.isConnected &&
        screen
          .getByRole<HTMLTextAreaElement>("textbox", { name: "Anything else" })
          .value.endsWith("No onions"),
    );
  });

  it("at 1280: keeps focus and what was typed in the editor through a read the replies make", async () => {
    const read = await viaHeldRead(1280, 800);
    const row = await bringReply(40, 100);
    replyButton(row).click();
    const notes = await vi.waitFor(() => screen.getByRole("textbox", { name: "Anything else" }));
    await userEvent.type(notes, "No onions");
    read.release();
    await repliesStill();
    const now = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Anything else" });
    expectPass(
      "rsvps editor through a read: focus stays in the field, with what was typed",
      document.activeElement === now && now.value.endsWith("No onions"),
      `${document.activeElement?.tagName} ${now.value}`,
    );
  });

  it("at 1280: walks Tab into the editor and out to the next guest, also from the last guest drawn", async () => {
    await openRsvps(1280, 800);
    for (const which of ["mid-list", "last drawn"] as const) {
      await bringReply(60, 100);
      const i = which === "mid-list" ? 60 : Math.max(...replies().map(indexOf));
      replyButton(reply(i)!).focus({ preventScroll: true });
      await userEvent.keyboard("{Enter}");
      const status = await vi.waitFor(() => screen.getByRole("combobox", { name: "Status" }));
      replyButton(reply(i)!).focus({ preventScroll: true });
      await userEvent.keyboard("{Tab}");
      expectPass(
        `rsvps editor tab ${which}: Tab from the reply goes to Status`,
        document.activeElement === status,
        `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
      );
      screen.getByRole("button", { name: "Cancel" }).focus();
      await userEvent.keyboard("{Tab}");
      await frames();
      const next = reply(i + 1);
      const first = next?.querySelector<HTMLElement>("button, a[href], input, select, textarea");
      expectPass(
        `rsvps editor tab ${which}: Tab from Cancel goes to the next guest's first control, a badge or its reply`,
        first != null && document.activeElement === first,
        `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
      );
      screen.getByRole("button", { name: "Cancel" }).click();
      await repliesStill();
    }
  });

  it("at 1280: gives focus back to the guest's reply after Cancel and Save, the page still", async () => {
    await openRsvps(1280, 800);
    const net = answerPuts();
    const row = await bringReply(150, 200);
    const name = nameIn(row);
    replyButton(row).click();
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy());
    screen.getByRole("button", { name: "Cancel" }).click();
    await repliesStill();
    expectPass(
      "rsvps back: Cancel gives focus to the guest's reply",
      document.activeElement === replyButton(reply(150)!),
      `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
    );
    await chooseStatus(reply(150)!, "declined");
    const neighbour = reply(152)!;
    const getsBefore = net.gets();
    await frames(1);
    const y = scrollY;
    const scrolls = everyFrame(() => scrollY - y);
    screen.getByRole("button", { name: "Save reply" }).click();
    (await screen.findByRole("button", { name: "Record the no" })).click();
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull());
    await repliesStill();
    const paged = scrolls();
    const saved = reply(150)!;
    expectPass(
      "rsvps back: Save gives focus to the guest's reply, now Edit",
      document.activeElement === replyButton(saved) &&
        replyButton(saved).getAttribute("aria-label") === `Edit reply for ${name}`,
      `${document.activeElement?.getAttribute("aria-label")}`,
    );
    expectPass(
      "rsvps back: the saved guest shows the new status",
      saved.textContent?.includes("Declined") === true,
    );
    expectPass(
      "rsvps back: the page held on every frame of the save",
      paged.every((m) => Math.abs(m) <= 1),
      paged.join(", "),
    );
    expectPass(
      "rsvps back: one PUT and no read of the replies",
      net.puts.length === 1 && net.gets() === getsBefore,
      `${net.puts.length} PUT, ${net.gets() - getsBefore} GET`,
    );
    expectPass(
      "rsvps back: a guest the save did not touch is the same element",
      neighbour.isConnected && reply(152) === neighbour,
    );
    expectPass("rsvps back: rows and spacers still meet", flowing(), flowEdges());
  });
});
