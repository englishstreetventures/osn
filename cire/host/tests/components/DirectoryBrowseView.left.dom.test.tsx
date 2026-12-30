import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import DirectoryBrowseView from "../../src/components/DirectoryBrowseView";
import { __resetDirectoryCache, freshDirectoryPage } from "../../src/lib/directory-store";
import {
  __resetVendorsCache,
  hasCachedVendors,
  setCachedVendors,
} from "../../src/lib/vendors-store";
import { calendar, json, LISTING } from "../test-support/vendor-days";

const LEFT = "This vendor is no longer on Cire.";
const UNREAD = "The rest of this listing didn't load.";
const CONTACT = { email: "hello@acme.example", phone: "02 5550 0101" };
const PACKAGES = [{ id: "dvk_1", name: "Garden ceremony", description: null, price: null }];
const enquiriesLink = { href: "#/w/w1/vendors/enquiries", onOpen: vi.fn() };
const missing = (error: string) => () => json({ error }, 404);

let row: object;
let contact: () => Response | Promise<Response>;
let add: () => Response;

beforeEach(() => {
  row = { ...LISTING, availability: [] };
  contact = missing("listing_not_found");
  add = missing("listing_not_found");
  setCachedVendors("w1", []);
  authFetch.mockImplementation(async (url: string) => {
    const { pathname } = new URL(url, location.href);
    if (pathname.endsWith("/contact")) return contact();
    if (pathname.endsWith("/add")) return add();
    if (pathname.endsWith("/availability")) return json({ availability: calendar() });
    if (pathname.endsWith("/vendors")) return json({ vendors: [] });
    return json({
      listings: [row, { ...LISTING, id: "LB", name: "Quiet Quartet" }],
      total: 2,
    });
  });
});
afterEach(() => {
  cleanup();
  __resetDirectoryCache();
  __resetVendorsCache();
  vi.clearAllMocks();
});

const card = async (name = "Acme Venue") =>
  within((await screen.findByText(name, { selector: "li *" })).closest("li")!);
const browse = (props: { canEdit?: boolean; locked?: boolean } = {}) => {
  render(() => (
    <DirectoryBrowseView
      weddingId="w1"
      canEdit={props.canEdit ?? true}
      enquiriesLink={props.locked ? enquiriesLink : undefined}
    />
  ));
  return card();
};
const open = async () => {
  fireEvent.click((await card()).getByRole("button", { name: "View" }));
  return within(await screen.findByRole("dialog", { name: "Acme Venue" }));
};
const OFFERS = { name: /^(Enquire|Add to wedding|Confirm|Try again)/ };
const listsAreStale = () => {
  expect(freshDirectoryPage("w1")).toBeNull();
  expect(hasCachedVendors("w1")).toBe(false);
};

describe("a listing that was deleted while its card is on screen", () => {
  it.each([
    ["on Crimson", {}],
    ["below it", { locked: true }],
    ["for a co-host who can only look", { canEdit: false }],
  ])("says so as it is opened, and offers nothing more: %s", async (_who, props) => {
    await browse(props);
    const dialog = await open();
    expect(await dialog.findByRole("alert")).toHaveTextContent(LEFT);
    expect(dialog.queryByRole("button", OFFERS)).toBeNull();
    expect(dialog.queryByText("Loading contact details…")).toBeNull();
    expect(dialog.queryByRole("heading", { name: "Availability" })).toBeNull();
    listsAreStale();
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    const gone = await card();
    expect(gone.getByText(LEFT)).toBeInTheDocument();
    expect(gone.queryByRole("button", OFFERS)).toBeNull();
    expect((await card("Quiet Quartet")).queryByText(LEFT)).toBeNull();
  });

  it("keeps the focus in the dialog when it takes away what held it", async () => {
    let land: (res: Response) => void = () => {};
    contact = () => new Promise((resolve) => (land = resolve));
    await browse();
    const dialog = await open();
    dialog.getByRole("button", { name: "Add to wedding" }).focus();
    land(json({ error: "listing_not_found" }, 404));
    await dialog.findByRole("alert");
    expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Close" }));
  });

  it("says so on its card as it is added, and keeps the focus there", async () => {
    const acme = await browse();
    const button = acme.getByRole("button", { name: "Add to wedding" });
    button.focus();
    fireEvent.click(button);
    expect(await acme.findByRole("alert")).toHaveTextContent(LEFT);
    expect(acme.queryByRole("button", OFFERS)).toBeNull();
    expect(screen.queryByText(/Couldn't add this vendor/)).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(acme.getByRole("button", { name: "View" })),
    );
    listsAreStale();
  });

  it("says so as it is added from the opened listing, in place of what it held", async () => {
    contact = () => json({ contact: CONTACT, photos: [], packages: PACKAGES });
    await browse();
    const dialog = await open();
    await dialog.findByText(CONTACT.email);
    const button = dialog.getByRole("button", { name: "Add to wedding" });
    button.focus();
    fireEvent.click(button);
    expect(await dialog.findByRole("alert")).toHaveTextContent(LEFT);
    expect(dialog.queryByText(CONTACT.email)).toBeNull();
    expect(dialog.queryByRole("heading", { name: "Packages" })).toBeNull();
    expect(dialog.queryByRole("button", OFFERS)).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Close" })),
    );
  });

  it("says so once the composer finds it gone, and is shut", async () => {
    contact = () => json({ contact: CONTACT });
    const acme = await browse({ locked: true });
    const before = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string) =>
      /\/(reach|enquiries)$/.test(url) ? json({ error: "listing_not_found" }, 404) : before(url),
    );
    fireEvent.click(acme.getByRole("button", { name: "Enquire with Acme Venue" }));
    const composer = within(await screen.findByRole("dialog", { name: /Enquire with/ }));
    await composer.findByText(LEFT);
    fireEvent.click(composer.getByRole("button", { name: "Cancel" }));
    expect(acme.getByText(LEFT)).toBeInTheDocument();
    expect(acme.queryByRole("button", OFFERS)).toBeNull();
    expect(document.activeElement).toBe(acme.getByRole("button", { name: "View" }));
  });

  it("keeps the way to an enquiry already sent", async () => {
    row = { ...LISTING, enquired: true, inWedding: true };
    const acme = await browse({ locked: true });
    await (await open()).findByRole("alert");
    expect(
      acme.getByRole("link", { name: "See your enquiry with Acme Venue" }),
    ).toBeInTheDocument();
  });
});

describe("a listing of a wedding that cannot be read", () => {
  beforeEach(() => {
    contact = missing("wedding_not_found");
    add = missing("wedding_not_found");
  });

  it("is not said to have gone, and can be tried again", async () => {
    await browse();
    const dialog = await open();
    expect(await dialog.findByText(UNREAD)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Add to wedding" }));
    expect(await screen.findByText(/Couldn't add this vendor/)).toBeInTheDocument();
    expect(screen.queryByText(LEFT)).toBeNull();
    expect(hasCachedVendors("w1")).toBe(true);
  });
});
