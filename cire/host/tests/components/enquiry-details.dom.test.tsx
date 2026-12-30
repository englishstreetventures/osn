import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, Show } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import EnquireDialog from "../../src/components/EnquireDialog";
import EnquiryThread from "../../src/components/EnquiryThread";
import { hideVendor } from "../../src/lib/deleted-vendors";
import {
  __resetEnquiriesCache,
  type EnquiryListItem,
  hasCachedEnquiries,
  peekCachedEnquiries,
  setCachedEnquiries,
} from "../../src/lib/enquiries-store";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";
import { NOT_IN_BUDGET } from "../test-support/vendor-budget-server";

const authFetch = vi.fn();
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

const { success, failure, haptic } = vi.hoisted(() => ({
  success: vi.fn(),
  failure: vi.fn(),
  haptic: vi.fn(),
}));
vi.mock("@shared/toast", () => ({ toast: { success, error: failure } }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic }));

const CEREMONY = {
  id: "evt_1",
  name: "Garden Ceremony",
  date: "2027-03-06",
  canSendName: true,
};
const LUNCH = { id: "evt_2", name: "Lunch at The Mill", date: "2027-03-07", canSendName: false };

const reachOf = (sharing: unknown, listing: Record<string, unknown> = {}) => ({
  listing: { id: "dv_1", repliesByEmail: false, canReceive: true, ...listing },
  ...(sharing === undefined ? {} : { sharing }),
});
const SHARING = { enquired: null, events: [CEREMONY, LUNCH], guestCountEstimate: 140 };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const posted: Record<string, unknown>[] = [];
let reaches: unknown[] = [];
let sends: Response[] = [];

beforeEach(() => {
  posted.length = 0;
  reaches = [reachOf(SHARING)];
  sends = [];
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/reach")) return json(reaches.length > 1 ? reaches.shift() : reaches[0]);
    if (url.endsWith("/vendors")) return json({ vendors: [] });
    posted.push(JSON.parse(String(init!.body)) as Record<string, unknown>);
    return sends.shift() ?? json({ enquiry: { id: "enq_1", routing: "thread" } }, 201);
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const onClose = vi.fn();
function open() {
  render(() => (
    <EnquireDialog
      open
      weddingId="wed_1"
      directoryVendorId="dv_1"
      category="florals"
      vendorName="Blue Roses"
      onClose={onClose}
    />
  ));
  fireEvent.input(screen.getByRole("textbox", { name: "Your message" }), {
    target: { value: "Hello" },
  });
}
const area = () => screen.findByRole("textbox", { name: /^Area/ });
const guests = () => screen.getByRole("spinbutton", { name: /^Guests/ });
const type = (el: HTMLElement, value: string) => fireEvent.input(el, { target: { value } });
const tick = (name: RegExp) => fireEvent.click(screen.getByRole("checkbox", { name }));
const preview = () => screen.getByRole("region", { name: "What this vendor will get" });
const send = () => fireEvent.click(screen.getByRole("button", { name: "Send" }));
const sentDetails = async () => {
  await waitFor(() => expect(posted.length).toBeGreaterThan(0));
  return posted.at(-1)!.details;
};

describe("EnquireDialog details", () => {
  it("starts with nothing chosen, and sends no details key", async () => {
    open();
    expect(await area()).toHaveValue("");
    expect(guests()).toHaveValue(null);
    for (const box of screen.getAllByRole("checkbox")) expect(box).not.toBeChecked();
    expect(within(preview()).queryAllByRole("definition")).toEqual([]);
    send();
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(Object.hasOwn(posted[0]!, "details")).toBe(false);
  });

  it("shows exactly what goes before Send: the date alone, then the name once it is asked for", async () => {
    open();
    type(await area(), "  Bowral ");
    tick(/Garden Ceremony/);
    const lines = () =>
      within(preview())
        .getAllByRole("definition")
        .map((el) => el.textContent);
    expect(lines()).toEqual(["Sat, 6 Mar 2027", "Bowral"]);
    expect(preview()).not.toHaveTextContent("Garden Ceremony");
    tick(/^Send the event name/);
    expect(lines()).toEqual(["Garden Ceremony on Sat, 6 Mar 2027", "Bowral"]);
    send();
    expect(await sentDetails()).toEqual({
      events: [{ id: "evt_1", date: "2027-03-06", name: "Garden Ceremony" }],
      area: "Bowral",
    });
  });

  it("never sends a name that cannot go, and offers no name choice when only that one is picked", async () => {
    open();
    await area();
    tick(/Lunch at The Mill/);
    expect(screen.queryByRole("checkbox", { name: /^Send the event name/ })).toBeNull();
    tick(/Garden Ceremony/);
    tick(/^Send the event name/);
    send();
    expect(await sentDetails()).toEqual({
      events: [
        { id: "evt_1", date: "2027-03-06", name: "Garden Ceremony" },
        { id: "evt_2", date: "2027-03-07" },
      ],
    });
  });

  it("forgets the name choice when its last event is taken off", async () => {
    open();
    await area();
    tick(/Garden Ceremony/);
    tick(/^Send the event name/);
    tick(/Garden Ceremony/);
    tick(/Garden Ceremony/);
    expect(screen.getByRole("checkbox", { name: /^Send the event name/ })).not.toBeChecked();
  });

  it("fills the guest number from Settings only on a press", async () => {
    open();
    await area();
    expect(guests()).toHaveValue(null);
    fireEvent.click(screen.getByRole("button", { name: /Use 140/ }));
    expect(guests()).toHaveValue(140);
    send();
    expect(await sentDetails()).toEqual({ guestCount: 140 });
  });

  it("offers no guest number when Settings holds none", async () => {
    reaches = [reachOf({ ...SHARING, guestCountEstimate: null })];
    open();
    await area();
    expect(screen.queryByRole("button", { name: /^Use/ })).toBeNull();
  });

  it.each(["0", "1.5", "-3", "10001"])("holds Send back for %s guests, and says why", async (n) => {
    open();
    await area();
    type(guests(), n);
    expect(await screen.findByRole("alert")).toHaveTextContent("a whole number from 1 to 10,000");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    type(guests(), "");
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("offers no details an API that predates them would drop", async () => {
    reaches = [reachOf(undefined, { repliesByEmail: true })];
    open();
    await screen.findByText(/replies by email/);
    expect(screen.queryByRole("textbox", { name: /^Area/ })).toBeNull();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("offers no details for a vendor that can't take an enquiry", async () => {
    reaches = [reachOf(SHARING, { canReceive: false })];
    open();
    await screen.findByText(/can't take enquiries yet/);
    expect(screen.queryByRole("textbox", { name: /^Area/ })).toBeNull();
  });

  it("says so when the wedding has no dated events, and still takes an area", async () => {
    reaches = [reachOf({ ...SHARING, events: [] })];
    open();
    type(await area(), "Bowral");
    expect(screen.queryByRole("checkbox")).toBeNull();
    send();
    expect(await sentDetails()).toEqual({ area: "Bowral" });
  });

  it("after an event changed: says so, shows it as it is now, and keeps the rest", async () => {
    reaches = [
      reachOf(SHARING),
      reachOf({ ...SHARING, events: [{ ...CEREMONY, date: "2027-03-13" }] }),
    ];
    sends = [json({ error: "event_details_changed" }, 409)];
    open();
    type(await area(), "Bowral");
    tick(/Garden Ceremony/);
    tick(/Lunch at The Mill/);
    send();
    expect(await screen.findByRole("alert")).toHaveTextContent(/events changed/i);
    await waitFor(() => expect(preview()).toHaveTextContent("Sat, 13 Mar 2027"));
    expect(preview()).not.toHaveTextContent("7 Mar");
    expect(screen.getByRole("textbox", { name: "Your message" })).toHaveValue("Hello");
    expect(await area()).toHaveValue("Bowral");
    expect(onClose).not.toHaveBeenCalled();
    send();
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]!.details).toEqual({
      events: [{ id: "evt_1", date: "2027-03-13" }],
      area: "Bowral",
    });
  });

  it("puts a refused area's reason on the area, and clears it as the couple types", async () => {
    sends = [json({ error: "area_names_place" }, 400)];
    open();
    const box = await area();
    type(box, "The Mill");
    send();
    await waitFor(() => expect(box).toHaveAccessibleDescription(/suburb or town only/i));
    expect(box).toHaveAttribute("aria-invalid", "true");
    type(box, "Bowral");
    expect(box).not.toHaveAttribute("aria-invalid");
  });

  it("turns off a second send that would change nothing", async () => {
    reaches = [reachOf({ ...SHARING, enquired: "stands" })];
    open();
    await screen.findByText(/already enquired with this vendor/i);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.queryByRole("textbox", { name: /^Area/ })).toBeNull();
  });

  it("learns from a refused send that a co-host wrote first", async () => {
    reaches = [reachOf(SHARING), reachOf({ ...SHARING, enquired: "stands" })];
    sends = [json({ error: "already_enquired" }, 409)];
    open();
    type(await area(), "Bowral");
    send();
    await screen.findByText(/already enquired with this vendor/i);
    expect(screen.getByRole("textbox", { name: "Your message" })).toHaveValue("Hello");
    expect(success).not.toHaveBeenCalled();
  });

  it.each([
    ["thread", /conversation in Cire/, success],
    ["email", /^Nothing was sent: your enquiry is still an email\.$/, failure],
  ] as const)(
    "a send that moves an old enquiry says what came of it: %s",
    async (routing, words, toast) => {
      reaches = [reachOf({ ...SHARING, enquired: "can_move" })];
      sends = [json({ enquiry: { id: "enq_1", routing } }, 201)];
      open();
      await screen.findByText(/isn't sent/);
      expect(screen.queryByRole("textbox", { name: /^Area/ })).toBeNull();
      send();
      await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringMatching(words)));
      expect(Object.hasOwn(posted[0]!, "details")).toBe(false);
    },
  );
});

describe("EnquiryThread details", () => {
  const enquiry: EnquiryListItem = {
    id: "enq_1",
    weddingId: "wed_1",
    directoryVendorId: "dv_1",
    vendorId: "v_1",
    zapChatId: null,
    status: "open",
    createdBy: "p_1",
    quotedMinor: null,
    lastMessageAt: 0,
    createdAt: 0,
    updatedAt: 0,
    vendorName: "Blue Roses",
    category: "florals",
    routing: "thread",
    emailCarriesAddress: false,
    emailed: false,
    emailFailed: false,
    emailedUnclaimed: false,
    senderLeft: false,
  };
  const thread = (over: Partial<EnquiryListItem>) =>
    render(() => (
      <EnquiryThread
        enquiry={{ ...enquiry, ...over }}
        messages={[]}
        ended={null}
        loading={false}
        error={null}
        ownProfileId="p_1"
        currency="AUD"
        canEdit
        onBack={() => {}}
        onSend={async () => {}}
        onDelete={() => {}}
        {...NOT_IN_BUDGET}
      />
    ));

  it("shows the couple what they sent with it", () => {
    thread({ details: { events: [{ date: "2027-03-06" }], area: "Bowral" } });
    expect(screen.getByRole("heading", { name: "Sent with your enquiry" })).toBeInTheDocument();
    expect(screen.getAllByRole("definition").map((el) => el.textContent)).toEqual([
      "Sat, 6 Mar 2027",
      "Bowral",
    ]);
  });

  it("shows nothing for an enquiry sent without details", () => {
    thread({});
    expect(screen.queryByRole("heading", { name: "Sent with your enquiry" })).toBeNull();
  });
});

describe("EnquireDialog details, when the send and the server disagree", () => {
  const found = () => screen.findByText(/already enquired with this vendor/i);

  it("announces that a co-host wrote first, even when the vendor cannot be read again", async () => {
    reaches = [reachOf(SHARING), { error: "nope" }];
    sends = [json({ error: "already_enquired" }, 409)];
    open();
    type(await area(), "Bowral");
    send();
    await found();
    expect(screen.getByRole("alert")).toHaveTextContent(/already enquired/i);
    expect(await screen.findByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.queryByRole("textbox", { name: /^Area/ })).toBeNull();
    expect(success).not.toHaveBeenCalled();
  });

  it.each([
    ["details on offer", reachOf(SHARING)],
    ["none, for want of an answer", {}],
  ])("does not call a send that wrote nothing sent, with %s", async (_label, reach) => {
    reaches = [reach];
    sends = [json({ enquiry: { id: "enq_1", routing: "thread" }, created: false }, 201)];
    open();
    send();
    await found();
    expect(screen.getByRole("alert")).toHaveTextContent(/already enquired/i);
    expect(screen.getByRole("textbox", { name: "Your message" })).toHaveValue("Hello");
    expect(success).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not say it shows the events as they are now when it could not read them", async () => {
    reaches = [reachOf(SHARING), { listing: {} }, reachOf(SHARING)];
    sends = [
      json({ error: "event_details_changed" }, 409),
      json({ error: "event_details_changed" }, 409),
    ];
    open();
    await area();
    tick(/Garden Ceremony/);
    send();
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't read them again/i);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/Check what/);
    send();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/Check what/));
  });

  it("forgets the name choice when the events read again leave no name to send", async () => {
    const unnameable = { ...CEREMONY, canSendName: false };
    reaches = [
      reachOf(SHARING),
      reachOf({ ...SHARING, events: [unnameable, { ...LUNCH, canSendName: true }] }),
    ];
    sends = [json({ error: "event_details_changed" }, 409)];
    open();
    await area();
    tick(/Garden Ceremony/);
    tick(/^Send the event name/);
    send();
    await screen.findByRole("alert");
    expect(screen.queryByRole("checkbox", { name: /^Send the event name/ })).toBeNull();
    tick(/Lunch at The Mill/);
    expect(screen.getByRole("checkbox", { name: /^Send the event name/ })).not.toBeChecked();
  });
});

describe("EnquireDialog details, in words and state", () => {
  const notice = (words: string) => screen.findByText(words);
  const message = () => screen.getByRole("textbox", { name: "Your message" });

  it("closes after a send, and puts the enquiry in the inbox list", async () => {
    setCachedEnquiries("wed_1", []);
    open();
    await area();
    send();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(success).toHaveBeenCalledWith("Enquiry sent");
    expect(haptic.mock.calls).toEqual([["commit"]]);
    expect(peekCachedEnquiries("wed_1")?.map((e) => [e.id, e.vendorName])).toEqual([
      ["enq_1", "Blue Roses"],
    ]);
    __resetEnquiriesCache();
  });

  it("says beside each event what of it can go", async () => {
    reaches = [
      reachOf({ ...SHARING, events: [CEREMONY, LUNCH, { ...LUNCH, id: "e3", name: "" }] }),
    ];
    open();
    await area();
    expect(screen.getByRole("group", { name: /^Event dates/ })).toBeInTheDocument();
    const said = (name: RegExp) => screen.getByRole("checkbox", { name });
    expect(said(/Garden Ceremony/)).toHaveAccessibleDescription("Sat, 6 Mar 2027");
    expect(said(/Lunch at The Mill/)).toHaveAccessibleDescription(
      "Sun, 7 Mar 2027. Its name holds a place or a link, so only the date can go.",
    );
    expect(said(/An event with no name/)).toHaveAccessibleDescription("Sun, 7 Mar 2027");
    expect(screen.queryByText(/No event has a date yet/)).toBeNull();
  });

  it("keeps the name choice as events are added, and counts them in its label", async () => {
    reaches = [reachOf({ ...SHARING, events: [CEREMONY, { ...LUNCH, canSendName: true }] })];
    open();
    await area();
    tick(/Garden Ceremony/);
    tick(/^Send the event name too$/);
    tick(/Lunch at The Mill/);
    expect(screen.getByRole("checkbox", { name: /^Send the event names too$/ })).toBeChecked();
  });

  it.each([
    [false, "Your message, your wedding's name, its currency and the service always go."],
    [
      true,
      "Your message, your wedding's name, its currency, the service and your email address always go.",
    ],
  ])("lists what always goes, when replying by email is %s", async (repliesByEmail, words) => {
    reaches = [reachOf(SHARING, { repliesByEmail })];
    open();
    await area();
    expect(within(preview()).getByText(words)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  const STANDING =
    "Everyone at this vendor can read your message, and we may email them a copy. Enquiries aren't end-to-end encrypted. Cire can read these messages to keep the marketplace safe — please don't share passwords or card details.";

  it("describes the message with the standing lines, and with the notice where there is one", async () => {
    open();
    await area();
    expect(message()).toHaveAccessibleDescription(STANDING);
    cleanup();
    reaches = [reachOf(SHARING, { repliesByEmail: true })];
    open();
    await notice("This vendor replies by email and will receive your email address.");
    expect(message()).toHaveAccessibleDescription(
      `This vendor replies by email and will receive your email address. ${STANDING}`,
    );
  });

  const BY_EMAIL = "This vendor replies by email and will receive your email address.";
  const CHANGED = "Your events changed. Check what this vendor will get. Send again to go ahead.";
  const UNREAD =
    "Your events changed, and we couldn't read them again. Press Send to try once more.";
  const alerts = () => screen.queryAllByRole("alert").map((el) => el.textContent);

  it.each([
    ["replies_by_email", `${BY_EMAIL} Send again to go ahead.`],
    ["event_details_changed", CHANGED],
  ])("after %s, says so once and in the dialog", async (error, words) => {
    sends = [json({ error }, 409)];
    open();
    await area();
    send();
    await notice(words);
    expect(alerts()).toEqual([words]);
    expect(failure).not.toHaveBeenCalled();
    expect(haptic.mock.calls).toEqual([["reject"]]);
    expect(await screen.findByRole("button", { name: "Send" })).toBeEnabled();
  });

  it.each([
    ["changed", reachOf(SHARING, { repliesByEmail: true }), CHANGED],
    ["changed and cannot be read again", {}, UNREAD],
  ])(
    "says that the events %s in an alert of its own, and leaves the email line as it was",
    async (_label, again, words) => {
      reaches = [reachOf(SHARING, { repliesByEmail: true }), again];
      sends = [json({ error: "event_details_changed" }, 409)];
      open();
      const standing = await notice(BY_EMAIL);
      send();
      await notice(words);
      expect(alerts()).toEqual([words]);
      expect(standing.isConnected).toBe(true);
      expect(standing.textContent).toBe(BY_EMAIL);
      expect(message()).toHaveAccessibleDescription(`${BY_EMAIL} ${words} ${STANDING}`);
    },
  );

  it("says it again when the events change twice", async () => {
    reaches = [reachOf(SHARING, { repliesByEmail: true })];
    sends = [
      json({ error: "event_details_changed" }, 409),
      json({ error: "event_details_changed" }, 409),
    ];
    open();
    await notice(BY_EMAIL);
    send();
    const first = await screen.findByRole("alert");
    send();
    await waitFor(() => expect(first.isConnected).toBe(false));
    expect(await screen.findByRole("alert")).toHaveTextContent(CHANGED);
  });

  it("announces the email line too when the read after a change is the first to say it", async () => {
    reaches = [reachOf(SHARING), reachOf(SHARING, { repliesByEmail: true })];
    sends = [json({ error: "event_details_changed" }, 409)];
    open();
    await area();
    send();
    await notice(CHANGED);
    expect(alerts()).toEqual([BY_EMAIL, CHANGED]);
  });

  it("asks for one more send once when the events change after the vendor turned to email", async () => {
    reaches = [reachOf(SHARING), reachOf(SHARING, { repliesByEmail: true })];
    sends = [
      json({ error: "replies_by_email" }, 409),
      json({ error: "event_details_changed" }, 409),
    ];
    open();
    await area();
    send();
    await notice(`${BY_EMAIL} Send again to go ahead.`);
    send();
    await notice(CHANGED);
    expect(alerts()).toEqual([CHANGED]);
    expect(await notice(BY_EMAIL)).toBeInTheDocument();
    expect(screen.getAllByText(/Send again/)).toHaveLength(1);
  });

  it("announces a co-host's enquiry in a new alert when the email line was on screen", async () => {
    reaches = [
      reachOf(SHARING, { repliesByEmail: true }),
      reachOf({ ...SHARING, enquired: "stands" }, { repliesByEmail: true }),
    ];
    sends = [json({ error: "already_enquired" }, 409)];
    open();
    const standing = await notice(BY_EMAIL);
    send();
    expect(await screen.findByRole("alert")).toHaveTextContent(/already enquired/i);
    expect(standing.isConnected).toBe(false);
  });

  it("moves to the refused area, and holds its reason while another field is typed in", async () => {
    sends = [json({ error: "area_names_place" }, 400)];
    open();
    const box = await area();
    expect(box).not.toHaveAttribute("aria-invalid", "true");
    type(box, "The Mill");
    send();
    await waitFor(() => expect(box).toHaveAttribute("aria-invalid", "true"));
    expect(box).toHaveFocus();
    type(guests(), "90");
    fireEvent.blur(box);
    expect(box).toHaveAttribute("aria-invalid", "true");
  });

  it("tidies the area when the field is left", async () => {
    open();
    const box = await area();
    type(box, "  Bowral   NSW ");
    fireEvent.blur(box);
    expect(box).toHaveValue("Bowral NSW");
  });

  it.each(["1", "10000"])("sends %s guests", async (n) => {
    open();
    await area();
    type(guests(), n);
    send();
    expect(await sentDetails()).toEqual({ guestCount: Number(n) });
  });

  it("holds Send for a blank message, and while a send is out", async () => {
    let land: (res: Response) => void = () => {};
    open();
    await area();
    type(message(), "   ");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    type(message(), "Hello");
    authFetch.mockImplementation(() => new Promise<Response>((resolve) => (land = resolve)));
    send();
    expect(await screen.findByRole("button", { name: "Sending…" })).toBeDisabled();
    land(json({ error: "enquiry_failed" }, 500));
    expect(await screen.findByRole("button", { name: "Send" })).toBeEnabled();
    expect(failure).toHaveBeenCalledWith("Something went wrong. Please try again.");
  });

  it("still lets an old enquiry move when the listing has lost its address", async () => {
    reaches = [reachOf({ ...SHARING, enquired: "can_move" }, { canReceive: false })];
    open();
    await screen.findByText(/isn't sent/);
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("starts empty again for another vendor", async () => {
    const [vendor, setVendor] = createSignal("dv_1");
    render(() => (
      <EnquireDialog
        open
        weddingId="wed_1"
        directoryVendorId={vendor()}
        category="florals"
        vendorName="Blue Roses"
        onClose={onClose}
      />
    ));
    type(await area(), "Bowral");
    tick(/Garden Ceremony/);
    setVendor("dv_2");
    await waitFor(async () => expect(await area()).toHaveValue(""));
    expect(within(preview()).queryAllByRole("definition")).toEqual([]);
  });
});

describe("the lists a send leaves behind", () => {
  const vendorRow = (directoryVendorId: string): VendorRow => ({
    id: `ven_${directoryVendorId}`,
    weddingId: "wed_1",
    directoryVendorId,
    name: "Blue Roses",
    category: "florals",
    status: "researching",
    contactName: null,
    email: null,
    phone: null,
    notes: null,
    quotedMinor: null,
    sortOrder: 0,
    createdAt: 0,
    updatedAt: 0,
  });
  const listReads = () =>
    authFetch.mock.calls.filter(([url]) => String(url).endsWith("/vendors")).length;
  afterEach(() => {
    __resetVendorsCache();
    __resetEnquiriesCache();
  });

  it.each([
    ["was sent", () => json({ enquiry: { id: "enq_1", routing: "thread" }, created: true }, 201)],
    ["was already there", () => json({ enquiry: { id: "enq_1" }, created: false }, 201)],
    ["was refused as already there", () => json({ error: "already_enquired" }, 409)],
  ])("reads My vendors again only when it lacks the vendor: the enquiry %s", async (_l, answer) => {
    for (const [listed, reads] of [
      ["dv_other", 1],
      ["dv_1", 0],
    ] as const) {
      setCachedVendors("wed_1", [vendorRow(listed)]);
      sends = [answer()];
      open();
      send();
      // eslint-disable-next-line no-await-in-loop
      await waitFor(() => expect(haptic).toHaveBeenCalled());
      expect(listReads()).toBe(reads);
      cleanup();
      haptic.mockClear();
      authFetch.mockClear();
      __resetVendorsCache();
    }
  });

  it("reads My vendors again after an enquiry with a vendor the couple had deleted", async () => {
    setCachedVendors("wed_1", [vendorRow("dv_1")]);
    hideVendor("ven_dv_1");
    open();
    send();
    await waitFor(() => expect(haptic).toHaveBeenCalled());
    expect(listReads()).toBe(1);
  });

  it("reads Enquiries again after a co-host's enquiry is found", async () => {
    setCachedEnquiries("wed_1", []);
    sends = [json({ error: "already_enquired" }, 409)];
    open();
    send();
    await screen.findByText(/already enquired with this vendor/i);
    expect(hasCachedEnquiries("wed_1")).toBe(false);
  });
});

describe("EnquireDialog closed while it sends", () => {
  const VENDORS = [
    { id: "dv_1", name: "Blue Roses" },
    { id: "dv_2", name: "Red Barn" },
  ];

  function openFrom() {
    const [vendor, setVendor] = createSignal<(typeof VENDORS)[number] | null>(VENDORS[0]!);
    render(() => (
      <Show when={vendor()}>
        {(v) => (
          <EnquireDialog
            open
            weddingId="wed_1"
            directoryVendorId={v().id}
            category="florals"
            vendorName={v().name}
            onClose={() => setVendor(null)}
          />
        )}
      </Show>
    ));
    return setVendor;
  }
  const holdSend = () => {
    let answer: (res: Response) => void = () => {};
    const reply = new Promise<Response>((resolve) => (answer = resolve));
    authFetch.mockImplementation(async (url: string) =>
      url.endsWith("/reach") ? json(reachOf(SHARING)) : reply,
    );
    return (res: Response) => answer(res);
  };
  const startSend = async () => {
    await area();
    fireEvent.input(screen.getByRole("textbox", { name: "Your message" }), {
      target: { value: "Hello" },
    });
    send();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  };

  it("leaves the next vendor's dialog open when the first send lands", async () => {
    const answer = holdSend();
    const setVendor = openFrom();
    await startSend();
    setVendor(VENDORS[1]!);
    await screen.findByText("Enquire with Red Barn");
    answer(json({ enquiry: { id: "enq_1", routing: "thread" }, created: true }, 201));
    await waitFor(() => expect(success).toHaveBeenCalledWith("Enquiry sent"));
    expect(screen.getByText("Enquire with Red Barn")).toBeInTheDocument();
  });

  it.each([
    ["it was refused", json({ error: "event_details_changed" }, 409), /your events changed/],
    ["a co-host wrote first", json({ error: "already_enquired" }, 409), /Nothing was sent/],
    ["the vendor replies by email", json({ error: "replies_by_email" }, 409), /replies by email/],
    ["the area was refused", json({ error: "area_names_place" }, 400), /the area reads as/],
  ])("says in a toast that %s once the dialog is gone", async (_label, res, words) => {
    const answer = holdSend();
    openFrom();
    await startSend();
    answer(res);
    await waitFor(() => expect(failure).toHaveBeenCalledWith(expect.stringMatching(words)));
    expect(success).not.toHaveBeenCalled();
  });
});
