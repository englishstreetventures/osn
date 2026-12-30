import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import EnquireDialog from "../../src/components/EnquireDialog";
import EnquiryThread from "../../src/components/EnquiryThread";
import { NOT_IN_BUDGET } from "../test-support/vendor-budget-server";

const WIDTHS = [320, 390, 768, 1024, 1280] as const;
const THEMES = ["light", "dark"] as const;
const shot = (name: string) => `../../../../e2e-artifacts/cire-enquiry-details/host/${name}.png`;
const UNBROKEN = "Sangeetandmehndi".repeat(8).slice(0, 119) + "…";

const REACH = {
  listing: { id: "dv_1", repliesByEmail: true, canReceive: true },
  sharing: {
    enquired: null,
    guestCountEstimate: 140,
    events: [
      { id: "e1", name: "Garden Ceremony", date: "2027-03-06", canSendName: true },
      { id: "e2", name: UNBROKEN, date: "2027-03-07", canSendName: true },
      { id: "e3", name: "Lunch at The Mill", date: "2027-03-08", canSendName: false },
    ],
  },
};

let answer: (res: Response) => void = () => {};

beforeEach(() => {
  const root = document.documentElement;
  root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
  root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
  authFetch.mockImplementation(
    () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
  );
});
afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
  document.documentElement.removeAttribute("style");
});

const land = () => answer(new Response(JSON.stringify(REACH), { status: 200 }));

const openDialog = () =>
  render(() => (
    <EnquireDialog
      open
      weddingId="w1"
      directoryVendorId="dv_1"
      category="florals"
      vendorName="Blue Roses"
      onClose={() => {}}
    />
  ));

async function settle() {
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
}

function overflowing(root: Element): string[] {
  return [root, ...root.querySelectorAll("*")]
    .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
    .filter(
      (el) => !el.closest(".sr-only, input, textarea") && getComputedStyle(el).display !== "inline",
    )
    .map((el) => `${el.tagName} ${el.scrollWidth} > ${el.clientWidth}`);
}

describe("the details in the enquiry dialog", () => {
  it("arrive under the message box without moving it", async () => {
    await page.viewport(1280, 900);
    openDialog();
    const box = screen.getByRole("textbox", { name: "Your message" });
    await settle();
    const before = box.getBoundingClientRect().top;
    land();
    await screen.findByRole("textbox", { name: /^Area/ });
    await settle();
    expect(box.getBoundingClientRect().top).toBe(before);
  });

  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      it(`fit the dialog with a long event name, ${width}px ${theme}`, async () => {
        await page.viewport(width, 844);
        document.documentElement.dataset.theme = theme;
        openDialog();
        land();
        await screen.findByRole("textbox", { name: /^Area/ });
        for (const box of screen.getAllByRole("checkbox")) await userEvent.click(box);
        await userEvent.click(screen.getByRole("checkbox", { name: "Send the event names too" }));
        await userEvent.type(screen.getByRole("textbox", { name: /^Area/ }), "Southern Highlands");
        await userEvent.click(screen.getByRole("button", { name: /^Use 140/ }));
        await settle();
        const dialog = document.querySelector("dialog")!;
        expect(overflowing(dialog)).toEqual([]);
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
          document.documentElement.clientWidth,
        );
        expect(screen.getAllByRole("definition").map((el) => el.textContent)).toEqual([
          "Garden Ceremony on Sat, 6 Mar 2027",
          `${UNBROKEN} on Sun, 7 Mar 2027`,
          "Mon, 8 Mar 2027",
          "Southern Highlands",
          "About 140",
        ]);
        await page.viewport(width, 1500);
        await page.screenshot({ path: shot(`dialog-${width}-${theme}`) });
      });

      it(`fit the couple's thread, ${width}px ${theme}`, async () => {
        await page.viewport(width, 844);
        document.documentElement.dataset.theme = theme;
        render(() => (
          <div class="bg-bg p-4">
            <EnquiryThread
              enquiry={{
                id: "enq_1",
                weddingId: "w1",
                directoryVendorId: "dv_1",
                vendorId: "v1",
                zapChatId: null,
                routing: "thread",
                emailCarriesAddress: false,
                emailed: false,
                emailFailed: false,
                emailedUnclaimed: false,
                senderLeft: false,
                status: "open",
                createdBy: "p1",
                quotedMinor: null,
                lastMessageAt: 0,
                createdAt: 0,
                updatedAt: 0,
                vendorName: "Blue Roses",
                category: "florals",
                details: {
                  events: [{ date: "2027-03-06", name: UNBROKEN }, { date: "2027-03-07" }],
                  area: "Southern Highlands",
                  guestCount: 140,
                },
              }}
              messages={[
                {
                  id: "m1",
                  side: "couple",
                  mine: true,
                  senderName: null,
                  body: "Are you free in March?",
                  createdAt: isoToEpochMilliseconds("2026-10-14T09:00:00Z"),
                },
              ]}
              ended={null}
              loading={false}
              error={null}
              ownProfileId="p1"
              currency="AUD"
              canEdit
              onBack={() => {}}
              onDelete={() => {}}
              onSend={async () => {}}
              {...NOT_IN_BUDGET}
            />
          </div>
        ));
        await settle();
        expect(overflowing(screen.getByRole("region", { name: "Sent with your enquiry" }))).toEqual(
          [],
        );
        await page.screenshot({ path: shot(`thread-${width}-${theme}`) });
      });
    }
  }
});
