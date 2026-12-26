import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";
import { pictureViewport, settle } from "../test-support/picture-each";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import { openVendor, vendorDetails } from "../test-support/vendor-page";

const SHOTS = "../../../../e2e-artifacts/cire-host/vendor-invite";
const LONG = "unbrokenaddressthatrunsonandonwithoutasinglebreakinitatall@example.com";
const LONG_NAME = "Unbrokenvendornamethatrunsonandonwithoutasinglebreakinituntilitreachestheeighty";
const FORM_CONTROL_PX = 34;

const UNLISTED: VendorRow = {
  id: "ven_2",
  weddingId: "wed_1",
  directoryVendorId: null,
  name: "Kyoto Lanterns",
  category: "florals",
  status: "researching",
  contactName: "Jo Park",
  email: LONG,
  phone: null,
  notes: null,
  quotedMinor: 480_000,
  sortOrder: 1,
  createdAt: 1,
  updatedAt: 1,
};
const LISTED: VendorRow = {
  ...UNLISTED,
  id: "ven_1",
  directoryVendorId: "dv_1",
  name: "Bower & Bloom",
  email: "jo@bower.test",
  sortOrder: 0,
  inviteEmail: LONG,
};

let answerSend: (res: Response) => void;
beforeEach(() => {
  __resetBudgetCache();
  __resetVendorsCache();
  authFetch.mockReset();
  authFetch.mockImplementation(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((answer) => {
        if (init?.method === "POST") answerSend = answer;
      }),
  );
});
afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
});

const spilling = (row: HTMLElement) => {
  const edge = row.getBoundingClientRect().right;
  const words = document.createRange();
  return [...row.querySelectorAll("*:not(output.sr-only)")]
    .filter((el) => {
      words.selectNodeContents(el);
      const right = Math.max(
        el.getBoundingClientRect().right,
        ...[...words.getClientRects()].map((line) => line.right),
      );
      const held = el.closest("[role=alert]")?.getBoundingClientRect().right ?? edge;
      return right > held;
    })
    .map((el) => el.outerHTML.slice(0, 80));
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const heightOf = (el: Element) => el.getBoundingClientRect().height;

const show = async (width: number, theme: "light" | "dark", vendors: VendorRow[]) => {
  await page.viewport(width, 900);
  document.documentElement.dataset.theme = theme;
  setCachedBudget("wed_1", NO_BUDGET);
  setCachedVendors("wed_1", vendors);
  render(() => (
    <div class="@container/panel" style={{ padding: "16px" }}>
      <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} />
    </div>
  ));
  openVendor(vendors[0]!.name);
  return async (row: HTMLElement, state: string) => {
    await settle();
    expect(spilling(row)).toEqual([]);
    row.scrollIntoView({ block: "center" });
    await pictureViewport(`${SHOTS}/${state}-${width}-${theme}.png`);
  };
};

describe("a vendor's invite panel", () => {
  for (const width of [320, 390, 1280]) {
    for (const theme of ["light", "dark"] as const) {
      it(`stays inside its row in every state of a send again at ${width}px, ${theme}`, async () => {
        const picture = await show(width, theme, [LISTED, UNLISTED]);
        const opener = button("Send invite again to Bower & Bloom");
        const row = vendorDetails().closest("section")!;
        await picture(row, "closed");
        fireEvent.click(opener);
        await picture(row, "form");
        expect(
          [screen.getByLabelText(/vendor email/i), button("Send invite"), button("Cancel")].map(
            heightOf,
          ),
        ).toEqual([FORM_CONTROL_PX, FORM_CONTROL_PX, FORM_CONTROL_PX]);

        fireEvent.click(button("Send invite"));
        await screen.findByRole("button", { name: "Sending…" });
        await picture(row, "sending");
        answerSend(Response.json({ error: "invite_limit" }, { status: 429 }));
        await screen.findByText(/five invites in 24 hours/);
        await picture(row, "limit");

        fireEvent.click(button("Send invite"));
        await screen.findByRole("button", { name: "Sending…" });
        answerSend(Response.json({ error: "invite_limit", addressChanged: true }, { status: 429 }));
        await screen.findByText(/old address has stopped working/);
        await picture(row, "limit-address-changed");

        fireEvent.click(button("Send invite"));
        await screen.findByRole("button", { name: "Sending…" });
        answerSend(Response.json({ invited: false }));
        await screen.findByText(/did not send\. Try again/);
        await picture(row, "not-sent");

        fireEvent.click(button("Send invite"));
        await screen.findByRole("button", { name: "Sending…" });
        answerSend(Response.json({ invited: true }));
        await screen.findByText(/^We emailed/);
        await picture(row, "sent");
      });

      it(`stays inside its row in every state of a first listing at ${width}px, ${theme}`, async () => {
        const picture = await show(width, theme, [{ ...UNLISTED, name: LONG_NAME }]);
        const opener = button(/^List in directory/);
        const row = vendorDetails().closest("section")!;
        fireEvent.click(opener);
        await picture(row, "list-form");

        fireEvent.click(button("List + invite"));
        await screen.findByRole("button", { name: "Listing…" });
        await picture(row, "listing");
        answerSend(Response.json({ error: "Internal error" }, { status: 500 }));
        await screen.findByText(/^Couldn't list that vendor/);
        await picture(row, "list-refused");

        fireEvent.click(button("List + invite"));
        await screen.findByRole("button", { name: "Listing…" });
        answerSend(Response.json({ directoryVendorId: "dv_2", invited: false }));
        await screen.findByText(/^Listed, but/);
        await picture(row, "listed-not-sent");

        button("Send invite").focus();
        await userEvent.keyboard("{Enter}");
        await screen.findByRole("button", { name: "Sending…" });
        answerSend(Response.json({ invited: true }));
        await screen.findByText(/^We emailed/);
        expect(document.activeElement).toBe(button("Done"));
        await picture(row, "listed-sent");
      });
    }
  }
});
