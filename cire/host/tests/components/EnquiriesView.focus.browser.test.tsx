import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));

import EnquiriesView from "../../src/components/EnquiriesView";
import { __resetEnquiriesCache, invalidateEnquiries } from "../../src/lib/enquiries-store";
import { enquiryRow } from "../test-support/vendor-budget-server";

const ROW = enquiryRow({ vendorName: "Rosewood Barn", zapChatId: "chat_1", status: "open" });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  cleanup();
  __resetEnquiriesCache();
});

it.each([
  ["on return to the tab", () => document.dispatchEvent(new Event("visibilitychange"))],
  ["by Load more", () => screen.getByText("Load more enquiries").click()],
])(
  "moves the focus from the reply box to the notice's place on a refusal %s",
  async (_how, ask) => {
    await page.viewport(360, 740);
    let refused = false;
    authFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/messages")) return json({ messages: [], ended: false });
      if (!url.includes("/enquiries")) return json({ items: [], payments: [] });
      return refused
        ? json({ error: "forbidden" }, 403)
        : json({ enquiries: [ROW], nextCursor: "1.enq_1" });
    });
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: /Rosewood Barn/ }));
    const box = await screen.findByPlaceholderText(/write a reply/i);
    box.focus();
    expect(document.activeElement).toBe(box);

    refused = true;
    invalidateEnquiries("wed_1");
    ask();

    const notice = await screen.findByText(/Couldn't load your enquiries/);
    await vi.waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(document.activeElement?.contains(notice)).toBe(true);
    expect(notice.checkVisibility()).toBe(true);
  },
);
