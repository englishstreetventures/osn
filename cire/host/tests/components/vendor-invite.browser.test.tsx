import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import VendorsView from "../../src/components/VendorsView";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";
import { settle } from "../test-support/picture-each";

const SHOTS = "../../../../e2e-artifacts/cire-host/vendor-invite";
const LONG = "unbrokenaddressthatrunsonandonwithoutasinglebreakinitatall@example.com";

const LISTED: VendorRow = {
  id: "ven_1",
  weddingId: "wed_1",
  directoryVendorId: "dv_1",
  name: "Bower & Bloom",
  category: "florals",
  status: "researching",
  contactName: "Jo Park",
  email: "jo@bower.test",
  phone: null,
  notes: null,
  quotedMinor: 480_000,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
  inviteEmail: LONG,
};
const UNLISTED = { ...LISTED, id: "ven_2", name: "Kyoto Lanterns", sortOrder: 1 };

let invited: boolean;
beforeEach(() => {
  __resetVendorsCache();
  authFetch.mockReset();
  authFetch.mockImplementation((_url: string, init?: RequestInit) =>
    init?.method === "POST"
      ? Promise.resolve(Response.json({ invited }))
      : new Promise<Response>(() => {}),
  );
});
afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
});

const spilling = (row: HTMLElement) => {
  const edge = row.getBoundingClientRect().right;
  const words = document.createRange();
  return [...row.querySelectorAll("*")]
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

describe("a vendor's invite panel", () => {
  for (const width of [320, 390, 1280]) {
    for (const theme of ["light", "dark"] as const) {
      it(`stays inside its row in every state at ${width}px, ${theme}`, async () => {
        await page.viewport(width, 900);
        document.documentElement.dataset.theme = theme;
        setCachedVendors("wed_1", [
          LISTED,
          { ...UNLISTED, directoryVendorId: null, inviteEmail: null },
        ]);
        render(() => (
          <div class="@container/panel" style={{ padding: "16px" }}>
            <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} />
          </div>
        ));
        const opener = screen.getByRole("button", { name: "Send invite again to Bower & Bloom" });
        const row = opener.closest("li")!;
        const holds = async (state: string) => {
          await settle();
          expect(spilling(row)).toEqual([]);
          await page.screenshot({ path: `${SHOTS}/${state}-${width}-${theme}.png` });
        };
        await holds("closed");
        fireEvent.click(opener);
        await holds("form");

        invited = false;
        fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
        await screen.findByText(/did not send/);
        await holds("not-sent");

        invited = true;
        fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
        await screen.findByText(/^We emailed/);
        await holds("sent");
      });
    }
  }
});
