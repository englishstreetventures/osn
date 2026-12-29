import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));

import EnquiriesView from "../../src/components/EnquiriesView";
import { addDays, localDay } from "../../src/lib/days";
import { __resetEnquiriesCache } from "../../src/lib/enquiries-store";
import { enquiryRow } from "../test-support/vendor-budget-server";

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1280, height: 900 },
] as const;
const THEMES = ["light", "dark"] as const;
const LOOKS = VIEWPORTS.flatMap((viewport) => THEMES.map((theme) => ({ viewport, theme })));
type Look = (typeof LOOKS)[number];

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const two = (n: number) => String(n).padStart(2, "0");
const yesterday = (hour: number, minute: number) =>
  isoToEpochMilliseconds(
    `${addDays(localDay(epochMilliseconds()), -1)}T${two(hour)}:${two(minute)}:00`,
  );

const ROW = enquiryRow({
  vendorName: "Rosewood Barn",
  category: "venue",
  zapChatId: "chat_1",
  status: "open",
  quotedMinor: null,
  lastMessageAt: yesterday(9, 53),
});

function answers(thread: object, row = ROW) {
  authFetch.mockImplementation(async (url: string) => {
    if (url.endsWith("/messages")) return json(thread);
    if (url.includes("/enquiries")) return json({ enquiries: [row], nextCursor: null });
    return json({ items: [], payments: [] });
  });
}

async function openThread({ viewport, theme }: Look) {
  await page.viewport(viewport.width, viewport.height);
  document.documentElement.dataset.theme = theme;
  render(() => (
    <div class="bg-bg p-4">
      <EnquiriesView weddingId="wed_1" currency="AUD" canEdit />
    </div>
  ));
  fireEvent.click(await screen.findByRole("button", { name: /Rosewood Barn/ }));
}

async function picture(state: string, { viewport, theme }: Look) {
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
  const root = document.documentElement;
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
  await page.screenshot({
    path: `../../../../e2e-artifacts/vendor-replies/${state}-host-${viewport.name}-${theme}.png`,
  });
}

beforeEach(() => {
  const root = document.documentElement;
  root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
  root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
});
afterEach(() => {
  cleanup();
  __resetEnquiriesCache();
  delete document.documentElement.dataset.theme;
  document.documentElement.removeAttribute("style");
});

describe.each(LOOKS)("the couple's thread, $viewport.name $theme", (look) => {
  it("names each person who wrote for the vendor", async () => {
    answers({
      messages: [
        {
          id: "a",
          side: "couple",
          mine: true,
          senderName: null,
          body: "Is the barn free on the first Saturday of March? We'd be about 120 guests.",
          createdAt: yesterday(9, 12),
        },
        {
          id: "b",
          side: "vendor",
          mine: false,
          senderName: "Priya Raman",
          body: "It is! I'll hold it for you until Friday.",
          createdAt: yesterday(9, 40),
        },
        {
          id: "c",
          side: "vendor",
          mine: false,
          senderName: "Tom Ashby",
          body: "Hi, Tom here. I run the kitchen.",
          createdAt: yesterday(9, 52),
        },
        {
          id: "d",
          side: "vendor",
          mine: false,
          senderName: "Tom Ashby",
          body: "Is there anything your guests can't eat?",
          createdAt: yesterday(9, 53),
        },
      ].toReversed(),
      ended: false,
    });
    await openThread(look);
    await screen.findByText(/hold it for you/);
    expect([...document.querySelectorAll("[data-sender]")].map((el) => el.textContent)).toEqual([
      "Priya Raman",
      "Tom Ashby",
    ]);
    await picture("named", look);
  });

  it("says a co-host wrote for the couple, and marks the reader's own after it", async () => {
    answers({
      messages: [
        {
          id: "a",
          side: "couple",
          mine: false,
          senderName: null,
          body: "Is the barn free on the first Saturday of March? We'd be about 120 guests.",
          createdAt: yesterday(9, 12),
        },
        {
          id: "b",
          side: "couple",
          mine: true,
          senderName: null,
          body: "And could we see it one evening this week?",
          createdAt: yesterday(9, 20),
        },
        {
          id: "c",
          side: "vendor",
          mine: false,
          senderName: "Priya Raman",
          body: "It is! Come by on Thursday at six.",
          createdAt: yesterday(9, 40),
        },
      ].toReversed(),
      ended: false,
    });
    await openThread(look);
    await screen.findByText(/Come by on Thursday/);
    expect([...document.querySelectorAll("[data-sender]")].map((el) => el.textContent)).toEqual([
      "Your co-host",
      "You",
      "Priya Raman",
    ]);
    await picture("cohost", look);
  });

  it("says a first message still waits, in place of the reply box", async () => {
    answers(
      {
        messages: [
          {
            id: "pending",
            side: "couple",
            mine: true,
            senderName: null,
            body: "Is the barn free on the first Saturday of March? We'd be about 120 guests.",
            createdAt: yesterday(9, 12),
          },
        ],
        ended: false,
      },
      { ...ROW, zapChatId: null },
    );
    await openThread(look);
    await screen.findByText(/first Saturday/);
    expect(screen.getByText(/hasn't reached Rosewood Barn yet\. You can write/)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    await picture("waiting", look);
  });

  it("says a first message went by email, in place of the reply box", async () => {
    answers(
      {
        messages: [
          {
            id: "pending",
            side: "couple",
            mine: true,
            senderName: null,
            body: "Is the barn free on the first Saturday of March? We'd be about 120 guests.",
            createdAt: yesterday(9, 12),
          },
        ],
        ended: false,
      },
      { ...ROW, zapChatId: null, emailedUnclaimed: true },
    );
    await openThread(look);
    await screen.findByText(/first Saturday/);
    expect(
      screen.getByText(
        "We've emailed your message to Rosewood Barn. You can write again here once they join Cire.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/not delivered yet/)).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    await picture("emailed", look);
  });

  it("says why the conversation ended", async () => {
    answers({ messages: [], ended: true });
    await openThread(look);
    await screen.findByText(/^This conversation has ended because/);
    expect(screen.queryByRole("textbox")).toBeNull();
    await picture("ended", look);
  });
});
