import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { MESSAGES } = await vi.hoisted(async () => {
  const { localTimeZone, Temporal } = await import("@shared/temporal");
  const sent = Temporal.Now.plainDateISO(localTimeZone()).toZonedDateTime({
    timeZone: localTimeZone(),
    plainTime: "12:00",
  }).epochMilliseconds;
  return {
    MESSAGES: [
      {
        id: "m_2",
        side: "vendor",
        mine: true,
        senderName: "Ana",
        body: "It is. I'll send a quote today.",
        createdAt: sent - 10 * 60_000,
      },
      {
        id: "m_1",
        side: "couple",
        mine: false,
        senderName: null,
        body: "Is the barn free on 14 March?",
        createdAt: sent - 90 * 60_000,
      },
    ],
  };
});

vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch: async () => new Response(null, { status: 404 }) }),
}));
vi.mock("../../src/lib/enquiries-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/enquiries-store")>()),
  getEnquiryMessages: async () => ({ messages: MESSAGES, ended: false, quotedMinor: null }),
}));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: () => {} }));

import VendorEnquiryThread from "../../src/components/VendorEnquiryThread";

const menu = () => screen.queryByRole("menu");

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
});

async function rightClickOpens(words: HTMLElement) {
  let at = { x: Number.NaN, y: Number.NaN };
  const record = (event: MouseEvent) => (at = { x: event.clientX, y: event.clientY });
  window.addEventListener("contextmenu", record, true);
  try {
    await userEvent.click(words, { button: "right", position: { x: 40, y: 10 } });
  } finally {
    window.removeEventListener("contextmenu", record, true);
  }
  const panel = await waitFor(() => {
    expect(menu()).not.toBeNull();
    return menu()!;
  });
  return { panel, at };
}

describe("a message's info in the vendor's thread, on a 390px phone", () => {
  it("opens at the pressed point as a popover inside the screen, and Escape hands focus back", async () => {
    await page.viewport(390, 844);
    render(() => (
      <VendorEnquiryThread
        enquiryId="enq_1"
        routing="thread"
        emailed={false}
        currency="AUD"
        onBack={() => {}}
      />
    ));
    const words = await screen.findByText("Is the barn free on 14 March?");
    const row = words.closest<HTMLElement>("li")!;
    const { panel, at } = await rightClickOpens(words);
    await Promise.all(panel.getAnimations().map((a) => a.finished.catch(() => {})));
    expect(panel.textContent).toContain("They sent");
    const box = panel.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(390);
    expect(box.bottom).toBeLessThanOrEqual(844);
    expect(Math.abs(box.top - at.y)).toBeLessThanOrEqual(4);
    expect(Math.min(Math.abs(box.left - at.x), Math.abs(box.right - at.x))).toBeLessThanOrEqual(4);
    expect(box.bottom).toBeLessThan(844 - 16);
    expect(box.width).toBeLessThan(390 - 16);

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(menu()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(document.activeElement).not.toBe(document.body);
  });
});
