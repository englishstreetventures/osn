import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
const { success, failure } = vi.hoisted(() => ({ success: vi.fn(), failure: vi.fn() }));
vi.mock("@shared/toast", () => ({ toast: { success, error: failure } }));

import EnquireDialog from "../../src/components/EnquireDialog";
import { __resetEnquiriesCache } from "../../src/lib/enquiries-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { enquiryRow } from "../test-support/vendor-budget-server";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const NOW = isoToEpochMilliseconds("2027-02-03T10:00:00");
const nextAt = epochMillisecondsToIso(isoToEpochMilliseconds("2027-02-03T13:00:00"));
const LIMIT =
  "This wedding has sent 20 enquiries in the last 24 hours. You can send the next one today at 1:00 pm.";
const RECENT =
  "It's too soon to write to this vendor again. You can send your enquiry today at 1:00 pm.";
const SENDER_LIMIT =
  "Your weddings have sent 40 enquiries in the last 24 hours. You can send the next one today at 1:00 pm.";
const SENDER_RECENT =
  "Another of your weddings wrote to this vendor in the last 24 hours. You can send this enquiry today at 1:00 pm.";
const BY_EMAIL = "This vendor replies by email and will receive your email address.";
const limited = () => json({ error: "enquiry_limit", limit: 20, nextAt }, 429);
const recent = () => json({ error: "enquired_recently", nextAt }, 409);
const senderLimited = () =>
  json({ error: "enquiry_limit", limit: 40, scope: "sender", nextAt }, 429);
const senderRecent = () => json({ error: "enquired_recently", scope: "sender", nextAt }, 409);
const accepted = () => json({ enquiry: enquiryRow(), created: true }, 201);

let sends: (() => Response | Promise<Response>)[];
let byEmail = false;
let mustWait: object | null = null;
let enquired: "stands" | "can_move" | "sender_left" | null = null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: NOW });
  sends = [];
  byEmail = false;
  mustWait = null;
  enquired = null;
  authFetch.mockImplementation(async (url: string) => {
    if (url.endsWith("/reach"))
      return json({
        listing: { repliesByEmail: byEmail, canReceive: true },
        mustWait,
        sharing: { enquired, events: [], guestCountEstimate: null },
      });
    if (url.endsWith("/vendors")) return json({ vendors: [] });
    return (sends.shift() ?? accepted)();
  });
});
afterEach(() => {
  cleanup();
  __resetEnquiriesCache();
  __resetVendorsCache();
  vi.clearAllMocks();
  vi.useRealTimers();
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
    ["the sender's weddings have sent their 40", senderLimited, SENDER_LIMIT],
    ["another of the sender's weddings wrote to this vendor", senderRecent, SENDER_RECENT],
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
    const standing = await screen.findByText(BY_EMAIL);
    fireEvent.click(sendButton());
    const refusal = await screen.findByRole("alert");
    expect(refusal.textContent).toBe(RECENT);
    expect(standing.isConnected).toBe(true);
    expect(standing.textContent).toBe(BY_EMAIL);
    const described = box()
      .getAttribute("aria-describedby")!
      .split(" ")
      .map((id) => document.getElementById(id));
    for (const said of [standing, refusal]) {
      expect(described.some((el) => el?.contains(said))).toBe(true);
    }
  });

  it("asks for no second send in the email line while the next one must wait", async () => {
    sends = [() => json({ error: "replies_by_email" }, 409), limited];
    open();
    fireEvent.click(sendButton());
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${BY_EMAIL} Send again to go ahead.`,
    );
    fireEvent.click(sendButton());
    await screen.findByText(LIMIT);
    expect(screen.getAllByRole("alert").map((said) => said.textContent)).toEqual([LIMIT]);
    expect(screen.getByText(BY_EMAIL)).toBeTruthy();
    expect(screen.queryByText(/Send again/)).toBeNull();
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

describe("a wait the API tells of before anything is sent", () => {
  const FIVE =
    "This wedding has sent 5 enquiries in the last 24 hours. You can send the next one today at 1:00 pm.";

  it.each([
    ["the wedding has sent all it may", { error: "enquiry_limit", limit: 5, nextAt }, FIVE],
    ["the vendor was written to within the day", { error: "enquired_recently", nextAt }, RECENT],
    [
      "the sender's weddings have sent all they may",
      { error: "enquiry_limit", limit: 40, scope: "sender", nextAt },
      SENDER_LIMIT,
    ],
    [
      "another of the sender's weddings wrote to the vendor",
      { error: "enquired_recently", scope: "sender", nextAt },
      SENDER_RECENT,
    ],
  ])("is said as the dialog opens, when %s", async (_label, wait, words) => {
    mustWait = wait;
    open();
    const said = await screen.findByText(words);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(box().getAttribute("aria-describedby")!.split(" ")).toContain(said.closest("[id]")!.id);
    expect(box().disabled).toBe(false);
    expect(sendButton().disabled).toBe(false);
  });

  it("is said again, out loud and once, when a send is refused", async () => {
    mustWait = { error: "enquired_recently", nextAt };
    sends = [recent];
    open();
    await screen.findByText(RECENT);
    fireEvent.click(sendButton());
    expect((await screen.findByRole("alert")).textContent).toBe(RECENT);
    expect(screen.getAllByText(RECENT)).toHaveLength(1);
  });

  it.each(["stands", "can_move"] as const)(
    "holds back no enquiry that is stored already (%s)",
    async (stored) => {
      mustWait = { error: "enquired_recently", nextAt };
      enquired = stored;
      open();
      await screen.findByText(/already enquired with this vendor/);
      expect(screen.queryByText(RECENT)).toBeNull();
    },
  );

  it("is not said once its time has passed", async () => {
    byEmail = true;
    mustWait = {
      error: "enquired_recently",
      nextAt: epochMillisecondsToIso(isoToEpochMilliseconds("2027-02-03T09:59:00")),
    };
    open();
    await screen.findByText(BY_EMAIL);
    expect(screen.queryByText(/too soon/)).toBeNull();
  });
});

it("sends nothing to a vendor whose enquiry stands under a sender who may not read it", async () => {
  enquired = "sender_left";
  open();
  await screen.findByText("You've already enquired with this vendor. Find it under Enquiries.");
  expect(box().disabled).toBe(true);
  expect(sendButton().disabled).toBe(true);
  expect(screen.queryByRole("region", { name: "What this vendor will get" })).toBeNull();
});

describe("a send that moves an earlier email enquiry", () => {
  it.each([
    ["has opened", "chat_1", "Your enquiry is now a conversation in Cire"],
    [
      "is still to open",
      null,
      "Your enquiry moves to a conversation in Cire, usually within a day",
    ],
  ])("says so when the conversation %s", async (_label, zapChatId, words) => {
    authFetch.mockImplementation(async (url: string) =>
      url.endsWith("/reach")
        ? json({ listing: {}, sharing: { enquired: "can_move", events: [] } })
        : json({ enquiry: enquiryRow({ zapChatId, emailed: true }), created: false }, 201),
    );
    open();
    await screen.findByText(/isn't sent/);
    fireEvent.click(sendButton());
    await waitFor(() => expect(success).toHaveBeenCalledWith(words));
  });
});

describe("a move that must wait", () => {
  it("says so in a toast while the earlier enquiry stands", async () => {
    enquired = "can_move";
    sends = [recent];
    open();
    await screen.findByText(/isn't sent/);
    fireEvent.click(sendButton());
    await waitFor(() => expect(failure).toHaveBeenCalledWith(RECENT));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says so in the dialog when the earlier enquiry has gone", async () => {
    enquired = "can_move";
    sends = [recent];
    open();
    await screen.findByText(/isn't sent/);
    enquired = null;
    fireEvent.click(sendButton());
    expect((await screen.findByRole("alert")).textContent).toBe(RECENT);
    expect(failure).not.toHaveBeenCalled();
  });
});

it("asks how the vendor replies with a POST, and says no old refusal when opened again", async () => {
  sends = [limited];
  const [shown, setShown] = createSignal(true);
  render(() => (
    <EnquireDialog
      open={shown()}
      weddingId="wed_1"
      directoryVendorId="dv_1"
      category="florals"
      vendorName="Blue Roses"
      listLocked
      onClose={() => setShown(false)}
    />
  ));
  expect(authFetch.mock.calls.find(([url]) => url.endsWith("/reach"))![1].method).toBe("POST");
  fireEvent.input(box(), { target: { value: "Hello" } });
  fireEvent.click(sendButton());
  await screen.findByText(LIMIT);
  setShown(false);
  flush();
  setShown(true);
  flush();
  await screen.findByRole("textbox", { name: "Your message" });
  expect(screen.queryByText(LIMIT)).toBeNull();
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
