import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import DirectoryBrowseView from "../../src/components/DirectoryBrowseView";
import {
  __resetDirectoryCache,
  markDirectoryListingEnquired,
  markDirectoryListingLeft,
} from "../../src/lib/directory-store";
import { __resetEnquiriesCache } from "../../src/lib/enquiries-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { enquiryRow } from "../test-support/vendor-budget-server";
import { json, LISTING } from "../test-support/vendor-days";

const onOpen = vi.fn();
const enquiriesLink = { href: "#/w/w1/vendors/enquiries", onOpen };
const listing = (over: object = {}) => ({ ...LISTING, enquired: false, ...over });

let rows: object[];
let page: () => Response | Promise<Response>;
let sent: () => Response;

beforeEach(() => {
  rows = [listing()];
  page = () => json({ listings: rows, total: rows.length });
  sent = () => json({ enquiry: enquiryRow({ directoryVendorId: "LA" }), created: true }, 201);
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url, location.href);
    if (pathname.endsWith("/reach"))
      return json({ listing: { repliesByEmail: false, canReceive: true } });
    if (pathname.endsWith("/enquiries") && init?.method === "POST") return sent();
    if (pathname.endsWith("/directory")) return page();
    if (pathname.endsWith("/contact")) return json({ contact: { email: null, phone: null } });
    throw new Error(`unexpected ${init?.method ?? "GET"} ${pathname}`);
  });
});
afterEach(() => {
  cleanup();
  __resetDirectoryCache();
  __resetEnquiriesCache();
  __resetVendorsCache();
  vi.clearAllMocks();
});

const asked = () => authFetch.mock.calls.map(([url]) => new URL(url, location.href).pathname);
const show = (canEdit = true) =>
  render(() => (
    <DirectoryBrowseView weddingId="w1" canEdit={canEdit} enquiriesLink={enquiriesLink} />
  ));
const card = async (name = "Acme Venue") =>
  within((await screen.findByText(name, { selector: "li *" })).closest("li")!);
const openListing = async (name?: string) => {
  fireEvent.click((await card(name)).getByRole("button", { name: "View" }));
  return within(await screen.findByRole("dialog", { name: name ?? "Acme Venue" }));
};
const write = async () => {
  const dialog = within(await screen.findByRole("dialog", { name: "Enquire with Acme Venue" }));
  fireEvent.input(dialog.getByRole("textbox", { name: "Your message" }), {
    target: { value: "Are you free in March?" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Send" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Enquire with Acme Venue" })).toBeNull(),
  );
};

describe("Browse on a plan without the vendor list", () => {
  it("offers Enquire as the card's action, and nothing that adds to a list", async () => {
    show();
    const acme = await card();
    expect(acme.getAllByRole("button").map((b) => b.textContent)).toEqual(["View", "Enquire"]);
    fireEvent.click(acme.getByRole("button", { name: "Enquire with Acme Venue" }));
    expect(await screen.findByRole("dialog", { name: "Enquire with Acme Venue" })).toBeTruthy();
  });

  it("says Enquired on a listing written to, and goes to Enquiries from it", async () => {
    rows = [listing({ inWedding: true, enquired: true })];
    show();
    const acme = await card();
    expect(acme.getByText("Enquired")).toBeTruthy();
    expect(acme.queryByRole("button", { name: /^Enquire/ })).toBeNull();
    const link = acme.getByRole("link", { name: "See your enquiry with Acme Venue" });
    expect(link.textContent).toBe("See your enquiry");
    expect(link.getAttribute("href")).toBe(enquiriesLink.href);
    fireEvent.click(link);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["in the stored list but never written to", listing({ inWedding: true })],
    ["from an API that does not say", { ...LISTING }],
  ])("still offers Enquire on a listing %s", async (_label, row) => {
    rows = [row];
    show();
    const acme = await card();
    expect(acme.getByRole("button", { name: "Enquire with Acme Venue" })).toBeTruthy();
    expect(acme.queryByText("Enquired")).toBeNull();
    expect(acme.queryByLabelText("Already added to this wedding")).toBeNull();
  });

  it("offers in the listing's dialog what its card offers", async () => {
    rows = [listing(), listing({ id: "LB", name: "Quiet Quartet", enquired: true })];
    show();
    const acme = await openListing();
    expect(acme.queryByRole("button", { name: /Add to wedding/ })).toBeNull();
    fireEvent.click(acme.getByRole("button", { name: "Enquire with Acme Venue" }));
    const composer = await screen.findByRole("dialog", { name: "Enquire with Acme Venue" });
    fireEvent.click(within(composer).getByRole("button", { name: "Cancel" }));
    fireEvent.click(acme.getByRole("button", { name: "Close" }));

    const quartet = await openListing("Quiet Quartet");
    expect(quartet.getByText("Enquired")).toBeTruthy();
    fireEvent.click(quartet.getByRole("link", { name: "See your enquiry with Quiet Quartet" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("reads as enquired after a send, in the card and the open dialog, with no new read", async () => {
    show();
    const acme = await openListing();
    fireEvent.click(acme.getByRole("button", { name: "Enquire with Acme Venue" }));
    await write();
    expect(acme.getByText("Enquired")).toBeTruthy();
    expect((await card()).getByText("Enquired")).toBeTruthy();
    expect(asked().filter((path) => path.endsWith("/directory"))).toHaveLength(1);
  });

  it.each([
    ["the wedding has sent its 20 for the day", { error: "enquiry_limit", limit: 20 }, 429],
    ["the wedding wrote to this vendor within the day", { error: "enquired_recently" }, 409],
  ])("still offers Enquire after a refused send, when %s", async (_label, body, status) => {
    const nextAt = epochMillisecondsToIso(epochMilliseconds() + 3 * 3_600_000);
    sent = () => json({ ...body, nextAt }, status);
    show();
    const acme = await openListing();
    fireEvent.click(acme.getByRole("button", { name: "Enquire with Acme Venue" }));
    const composer = within(await screen.findByRole("dialog", { name: "Enquire with Acme Venue" }));
    fireEvent.input(composer.getByRole("textbox", { name: "Your message" }), {
      target: { value: "Are you free in March?" },
    });
    fireEvent.click(composer.getByRole("button", { name: "Send" }));
    await composer.findByRole("alert");
    fireEvent.click(composer.getByRole("button", { name: "Cancel" }));
    for (const place of [acme, await card()]) {
      expect(place.getByRole("button", { name: "Enquire with Acme Venue" })).toBeTruthy();
      expect(place.queryByText("Enquired")).toBeNull();
    }
  });

  it("reads no vendor list and no budget through a whole enquiry", async () => {
    show();
    fireEvent.click((await card()).getByRole("button", { name: "Enquire with Acme Venue" }));
    await write();
    expect(asked().filter((path) => /\/(vendors|budget)$/.test(path))).toEqual([]);
  });

  it("still reads as enquired when the view opens again", async () => {
    const first = show();
    fireEvent.click((await card()).getByRole("button", { name: "Enquire with Acme Venue" }));
    await write();
    first.unmount();
    show();
    expect((await card()).getByText("Enquired")).toBeTruthy();
    expect(asked().filter((path) => path.endsWith("/directory"))).toHaveLength(1);
  });

  it("does not believe a read that was out when the enquiry was sent", async () => {
    let answer: (res: Response) => void = () => {};
    page = () => new Promise((resolve) => (answer = resolve));
    show();
    await waitFor(() => expect(asked()).toHaveLength(1));
    markDirectoryListingEnquired("w1", "LA");
    answer(json({ listings: [listing()], total: 1 }));
    expect((await card()).getByText("Enquired")).toBeTruthy();
  });

  it("believes a read made after the vendor left, and offers Enquire", async () => {
    markDirectoryListingEnquired("w1", "LA");
    markDirectoryListingLeft("w1", "LA");
    show();
    const acme = await card();
    expect(acme.getByRole("button", { name: "Enquire with Acme Venue" })).toBeTruthy();
    expect(acme.queryByText("Enquired")).toBeNull();
  });

  it("lets a viewer see what was sent, and offers them no Enquire", async () => {
    rows = [listing(), listing({ id: "LB", name: "Quiet Quartet", enquired: true })];
    show(false);
    const acme = await card();
    expect(acme.getAllByRole("button").map((b) => b.textContent)).toEqual(["View"]);
    const quartet = await card("Quiet Quartet");
    expect(quartet.getByText("Enquired")).toBeTruthy();
    expect(quartet.getByRole("link", { name: "See your enquiry with Quiet Quartet" })).toBeTruthy();
    const dialog = await openListing();
    expect(dialog.queryByRole("button", { name: /^Enquire/ })).toBeNull();
  });

  it("offers Add to wedding again when the plan rises with the page open", async () => {
    const [link, setLink] = createSignal<typeof enquiriesLink | undefined>(enquiriesLink);
    render(() => <DirectoryBrowseView weddingId="w1" canEdit enquiriesLink={link()} />);
    const acme = await card();
    setLink(undefined);
    flush();
    expect(acme.getByRole("button", { name: "Add to wedding" })).toBeTruthy();
    expect(acme.getAllByRole("button", { name: "Enquire with Acme Venue" })).toHaveLength(1);
    expect(asked()).toHaveLength(1);
  });

  it("says when the directory did not load, and when nothing matches", async () => {
    page = () => json({ error: "nope" }, 500);
    const failed = show();
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /Couldn't load the vendor directory/,
    );
    failed.unmount();
    page = () => json({ listings: [], total: 0 });
    show();
    expect(await screen.findByText("No vendors match your filters.")).toBeTruthy();
  });
});
