import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch: async () => new Response(null, { status: 404 }) }),
}));
vi.mock("../../src/lib/enquiries-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/enquiries-store")>()),
  getEnquiryMessages: read,
  replyToEnquiry: async () => ({
    id: "m_1",
    side: "vendor",
    mine: true,
    senderName: null,
    body: "Hello",
    createdAt: epochMilliseconds(),
  }),
}));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: () => {} }));

import VendorEnquiryThread from "../../src/components/VendorEnquiryThread";
import { setThemePreference } from "../../src/lib/preferences";

const SHOTS = "../../../../e2e-artifacts/cire-vendor/enquiry-thread";
const frame = () => new Promise(requestAnimationFrame);
const never = () => new Promise(() => {});

beforeEach(() => {
  read.mockReset();
  read.mockImplementation(never);
});
afterEach(async () => {
  cleanup();
  setThemePreference("system");
  await frame();
  await frame();
});

const open = () =>
  render(() => (
    <div class="page-frame py-8">
      <VendorEnquiryThread
        enquiryId="enq_1"
        routing="thread"
        emailed={false}
        currency="AUD"
        onBack={() => {}}
      />
    </div>
  ));

const hold = () =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>(".late-in");
    if (!el) throw new Error("no skeleton stands for the messages");
    return el;
  });

describe("the vendor's thread while its messages are read", () => {
  for (const [size, width, height] of [
    ["desktop", 1280, 900],
    ["phone", 390, 844],
  ] as const) {
    for (const theme of ["light", "dark"] as const) {
      it(`draws hollow bubbles after 300ms and paints no words, ${size}, ${theme}`, async () => {
        await page.viewport(width, height);
        setThemePreference(theme);
        open();
        const el = await hold();
        const wait = el
          .getAnimations()
          .find((a) => a instanceof CSSAnimation && a.animationName === "late-in")!;
        expect(Number.parseFloat(getComputedStyle(el).animationDelay)).toBeGreaterThan(0);
        wait.finish();
        const words = screen.getByText("Loading messages…");
        expect(words.getBoundingClientRect().width).toBeLessThanOrEqual(1);
        const bars = [...el.querySelectorAll("[data-skeleton-run]")];
        expect(bars.length).toBeGreaterThanOrEqual(3);
        for (const bar of bars) {
          const look = getComputedStyle(bar);
          expect(look.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
          expect(look.webkitTextFillColor).toBe("rgba(0, 0, 0, 0)");
          expect(look.animationName).toBe("pulse");
        }
        const [first, second] = [...el.querySelectorAll("li")].map((li) =>
          li.getBoundingClientRect(),
        );
        expect(first!.left).toBeLessThan(second!.left);
        for (const pulse of el.getAnimations({ subtree: true })) {
          if (pulse === wait) continue;
          pulse.pause();
          pulse.currentTime = 0;
        }
        await document.fonts.ready;
        await page.screenshot({ path: `${SHOTS}/waiting-${size}-${theme}.png` });
      });
    }
  }

  it("takes the failed read's alert down while it reads again", async () => {
    read.mockRejectedValueOnce(new Error("offline"));
    open();
    await screen.findByRole("alert");
    await userEvent.fill(screen.getByRole("textbox", { name: "Reply" }), "Hello");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await hold();
    expect(read).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
