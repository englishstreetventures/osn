import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { MESSAGES } = vi.hoisted(() => {
  const sent = new Date().setHours(12, 0, 0, 0);
  return {
    MESSAGES: [
      {
        id: "m_2",
        senderProfileId: "p-vendor",
        body: "It is. I'll send a quote today.",
        createdAt: sent - 10 * 60_000,
      },
      {
        id: "m_1",
        senderProfileId: "p-couple",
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
  getEnquiryMessages: async () => MESSAGES,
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
    await userEvent.hover(words);
    await vi.waitFor(
      async () => {
        if (!menu()) {
          window.getSelection()?.removeAllRanges();
          await userEvent.click(words, { button: "right", position: { x: 6, y: 6 } });
        }
        expect(menu()).not.toBeNull();
      },
      { timeout: 5_000, interval: 100 },
    );
  } finally {
    window.removeEventListener("contextmenu", record, true);
  }
  return { panel: menu()!, at };
}

describe("a message's info in the vendor's thread, on a 390px phone", () => {
  it("opens at the pressed point as a popover inside the screen, and Escape hands focus back", async () => {
    await page.viewport(390, 844);
    render(() => (
      <VendorEnquiryThread enquiryId="enq_1" ownProfileId="p-vendor" onBack={() => {}} />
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
    expect(Math.abs(box.top - at.y)).toBeLessThanOrEqual(12);
    expect(Math.min(Math.abs(box.left - at.x), Math.abs(box.right - at.x))).toBeLessThanOrEqual(12);
    expect(box.bottom).toBeLessThan(844 - 16);
    expect(box.width).toBeLessThan(390 - 16);

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(menu()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(document.activeElement).not.toBe(document.body);
  });
});
