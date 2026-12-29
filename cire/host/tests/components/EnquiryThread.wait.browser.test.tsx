import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));

import EnquiriesView from "../../src/components/EnquiriesView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import {
  __resetEnquiriesCache,
  type EnquiryListItem,
  setCachedEnquiries,
} from "../../src/lib/enquiries-store";
import { pictureViewport } from "../test-support/picture-each";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import { visibleWaitingWords } from "../test-support/waiting-words";

const W = "wed_1";
const SHOTS = "../../../../e2e-artifacts/cire-host/enquiry-thread";
const AT = isoToEpochMilliseconds("2026-10-14T01:00:00Z");

const enquiry: EnquiryListItem = {
  id: "enq_1",
  weddingId: W,
  directoryVendorId: "dv_1",
  vendorId: "ven_1",
  zapChatId: "chat_1",
  routing: "thread",
  emailCarriesAddress: false,
  emailed: false,
  emailFailed: false,
  emailedUnclaimed: false,
  senderLeft: false,
  status: "open",
  createdBy: "p_me",
  quotedMinor: null,
  lastMessageAt: AT,
  createdAt: AT,
  updatedAt: AT,
  vendorName: "Blue Roses",
  category: "florals",
};

const frame = () => new Promise(requestAnimationFrame);
let answer: (response: Response) => void;

beforeEach(() => {
  __resetEnquiriesCache();
  __resetBudgetCache();
  setCachedBudget(W, NO_BUDGET);
  setCachedEnquiries(W, [enquiry]);
  authFetch.mockReset();
  authFetch.mockImplementation(() => new Promise<Response>((resolve) => (answer = resolve)));
});

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ reducedMotion: "no-preference", colorScheme: "light" });
  await frame();
  await frame();
});

async function open() {
  render(() => (
    <div class="@container/frame">
      <main class="page-frame py-8">
        <EnquiriesView weddingId={W} currency="AUD" canEdit />
      </main>
    </div>
  ));
  (await screen.findByRole("button", { name: /Blue Roses/ })).click();
  return waitFor(() => {
    const el = document.querySelector<HTMLElement>(".late-in");
    if (!el) throw new Error("no skeleton stands for the messages");
    return el;
  });
}

describe("the couple's thread while its messages are read", () => {
  it("goes from the press to the skeleton to the messages, and never says there are none", async () => {
    let saidNone = false;
    const watch = new MutationObserver(() => {
      if (document.body.textContent?.includes("No messages yet")) saidNone = true;
    });
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    try {
      await open();
      answer(
        Response.json({
          messages: [
            {
              id: "m1",
              side: "couple",
              mine: true,
              senderName: null,
              body: "Are you free?",
              createdAt: AT,
            },
          ],
        }),
      );
      await screen.findByText("Are you free?");
    } finally {
      watch.disconnect();
    }
    expect(document.querySelector(".late-in")).toBeNull();
    expect(saidNone).toBe(false);
  });

  for (const [name, end, shown] of [
    ["was read", () => Response.json({ messages: [] }), "No messages yet"],
    ["failed", () => new Response(null, { status: 500 }), /load|try again/i],
  ] as const) {
    it(`draws the next enquiry's skeleton, and nothing of the last one that ${name}`, async () => {
      await page.viewport(1280, 900);
      setCachedEnquiries(W, [enquiry, { ...enquiry, id: "enq_2", vendorName: "Old Barn" }]);
      await open();
      answer(end());
      await waitFor(() => expect(document.querySelector(".late-in")).toBeNull());
      expect(screen.getAllByText(shown).length).toBeGreaterThan(0);
      const drawn: string[] = [];
      const nextOpen = () => screen.queryAllByText("Old Barn").length > 1;
      const next = screen.getByRole("button", { name: /Old Barn/ });
      const watch = new MutationObserver(() => {
        if (!nextOpen()) return;
        if (document.body.textContent?.includes("No messages yet")) drawn.push("none");
        if (screen.queryByRole("alert")) drawn.push("alert");
      });
      watch.observe(document.body, { subtree: true, childList: true, characterData: true });
      try {
        next.click();
        await waitFor(() => expect(nextOpen()).toBe(true));
        await frame();
        expect(document.querySelector(".late-in")).not.toBeNull();
      } finally {
        watch.disconnect();
      }
      expect(drawn).toEqual([]);
    });
  }

  for (const [size, width, height] of [
    ["desktop", 1280, 900],
    ["phone", 390, 844],
  ] as const) {
    for (const colorScheme of ["light", "dark"] as const) {
      it(`draws hollow bubbles after 300ms and paints no words, reduced motion too, ${size}, ${colorScheme}`, async () => {
        await page.viewport(width, height);
        await commands.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        const el = await open();
        expect(Number.parseFloat(getComputedStyle(el).animationDelay)).toBeGreaterThan(0);
        expect(visibleWaitingWords()).toEqual([]);
        expect(screen.getByText("Loading messages…").closest("[aria-busy]")).toBeNull();
        for (const animation of el.getAnimations()) animation.finish();
        const [first, second] = [...el.querySelectorAll("li")].map((li) =>
          li.getBoundingClientRect(),
        );
        expect(first!.left).toBeGreaterThan(second!.left);
        await document.fonts.ready;
        await pictureViewport(`${SHOTS}/waiting-${size}-${colorScheme}.png`);
      });
    }
  }
});
