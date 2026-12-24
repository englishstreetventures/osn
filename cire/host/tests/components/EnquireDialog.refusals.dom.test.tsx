import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, Show } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
const { success, failure } = vi.hoisted(() => ({ success: vi.fn(), failure: vi.fn() }));
vi.mock("@shared/toast", () => ({ toast: { success, error: failure } }));

import EnquireDialog from "../../src/components/EnquireDialog";
import { __resetEnquiriesCache } from "../../src/lib/enquiries-store";
import { nextSendWords } from "../../src/lib/next-send";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { enquiryRow } from "../test-support/vendor-budget-server";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const nextAt = new Date(Date.now() + 3 * 3_600_000).toISOString();
const later = nextSendWords(nextAt, Date.now());
const LIMIT = `You've sent 20 enquiries in the last 24 hours. You can send the next one ${later}.`;
const RECENT = `It's too soon to write to this vendor again. You can send your enquiry ${later}.`;
const limited = () => json({ error: "enquiry_limit", limit: 20, nextAt }, 429);
const recent = () => json({ error: "enquired_recently", nextAt }, 409);
const accepted = () => json({ enquiry: enquiryRow(), created: true }, 201);

let sends: (() => Response | Promise<Response>)[];
let byEmail = false;

beforeEach(() => {
  sends = [];
  byEmail = false;
  authFetch.mockImplementation(async (url: string) => {
    if (url.endsWith("/reach"))
      return json({ listing: { repliesByEmail: byEmail, canReceive: true } });
    if (url.endsWith("/vendors")) return json({ vendors: [] });
    return (sends.shift() ?? accepted)();
  });
});
afterEach(() => {
  cleanup();
  __resetEnquiriesCache();
  __resetVendorsCache();
  vi.clearAllMocks();
});

const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your message" });
const sendButton = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Send/ });
const vendorReads = () =>
  authFetch.mock.calls.filter(([url]) => String(url).endsWith("/vendors")).length;
const onClose = vi.fn();
function open(listLocked = true) {
  render(() => (
    <EnquireDialog
      open
      weddingId="wed_1"
      directoryVendorId="dv_1"
      category="florals"
      vendorName="Blue Roses"
      listLocked={listLocked}
      onClose={onClose}
    />
  ));
  fireEvent.input(box(), { target: { value: "Are you free in March?" } });
}

describe("an enquiry refused until later", () => {
  it.each([
    ["the wedding has sent its 20 for the day", limited, LIMIT],
    ["the wedding wrote to this vendor within the day", recent, RECENT],
  ])("says why in the dialog and keeps the message, when %s", async (_label, answer, words) => {
    sends = [answer];
    open();
    fireEvent.click(sendButton());
    expect((await screen.findByRole("alert")).textContent).toBe(words);
    expect(box().value).toBe("Are you free in March?");
    expect(sendButton().disabled).toBe(false);
    expect(box().getAttribute("aria-describedby")).toContain(screen.getByRole("alert").id);
    expect(onClose).not.toHaveBeenCalled();
    expect([success, failure].some((said) => said.mock.calls.length > 0)).toBe(false);
  });

  it("leaves focus on Send", async () => {
    sends = [limited];
    open();
    sendButton().focus();
    fireEvent.click(sendButton());
    await screen.findByRole("alert");
    await waitFor(() => expect(document.activeElement).toBe(sendButton()));
  });

  it("says it again when a second send is refused, and drops it once one goes", async () => {
    let answer: (res: Response) => void = () => {};
    sends = [limited, () => new Promise((resolve) => (answer = resolve)), accepted];
    open();
    fireEvent.click(sendButton());
    const first = await screen.findByRole("alert");
    fireEvent.click(sendButton());
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    answer(limited());
    expect(await screen.findByRole("alert")).not.toBe(first);
    fireEvent.click(sendButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(success).toHaveBeenCalledWith("Enquiry sent");
  });

  it("keeps saying that the vendor gets the couple's address by email", async () => {
    byEmail = true;
    sends = [recent];
    open();
    await screen.findByText(/replies by email/);
    fireEvent.click(sendButton());
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${RECENT} This vendor replies by email and will receive your email address.`,
    );
  });

  it("says it in a toast once the dialog is gone", async () => {
    let answer: (res: Response) => void = () => {};
    sends = [() => new Promise((resolve) => (answer = resolve))];
    const [shown, setShown] = createSignal(true);
    render(() => (
      <Show when={shown()}>
        <EnquireDialog
          open
          weddingId="wed_1"
          directoryVendorId="dv_1"
          category="florals"
          vendorName="Blue Roses"
          onClose={() => setShown(false)}
        />
      </Show>
    ));
    fireEvent.input(box(), { target: { value: "Hello" } });
    fireEvent.click(sendButton());
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    answer(limited());
    await waitFor(() => expect(failure).toHaveBeenCalledWith(LIMIT));
  });
});

describe("the vendor list after a send", () => {
  it.each([
    ["is not read while the plan has none", true, 0],
    ["is read on Crimson", false, 1],
  ])("%s", async (_label, listLocked, reads) => {
    open(listLocked);
    fireEvent.click(sendButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(vendorReads()).toBe(reads);
  });
});
