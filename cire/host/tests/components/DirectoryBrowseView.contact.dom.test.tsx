import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch, redirect } = vi.hoisted(() => ({ authFetch: vi.fn(), redirect: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: redirect,
}));

import DirectoryBrowseView from "../../src/components/DirectoryBrowseView";
import { __resetDirectoryCache } from "../../src/lib/directory-store";
import { json, LISTING } from "../test-support/vendor-days";

const FAILED = "This vendor's contact details didn't load.";
let contact: (listingId: string) => Response | Promise<Response>;

beforeEach(() => {
  contact = () => json({ contact: { email: "hello@acme.example", phone: "02 5550 0101" } });
  authFetch.mockImplementation(async (url: string) => {
    const { pathname } = new URL(url, location.href);
    const listingId = /\/directory\/([^/]+)\/contact$/.exec(pathname)?.[1];
    if (listingId) return contact(listingId);
    return json({ listings: [LISTING, { ...LISTING, id: "LB", name: "Quiet Quartet" }], total: 2 });
  });
});
afterEach(() => {
  cleanup();
  __resetDirectoryCache();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const asked = () =>
  authFetch.mock.calls
    .map(([url]) => new URL(url, location.href).pathname)
    .filter((path) => path.endsWith("/contact"));
const browse = (canEdit = true) =>
  render(() => <DirectoryBrowseView weddingId="w1" canEdit={canEdit} />);
const open = async (name = "Acme Venue") => {
  const card = (await screen.findByText(name, { selector: "li *" })).closest("li")!;
  fireEvent.click(within(card).getByRole("button", { name: "View" }));
  return within(await screen.findByRole("dialog", { name }));
};
const close = (dialog: Awaited<ReturnType<typeof open>>) =>
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));

describe("a vendor's contact details in its opened listing", () => {
  it.each([true, false])(
    "are asked for as it opens, and not before, can edit: %s",
    async (edit) => {
      browse(edit);
      await screen.findByText("Acme Venue");
      expect(asked()).toEqual([]);
      const dialog = await open();
      expect(await dialog.findByText("hello@acme.example")).toBeTruthy();
      expect(dialog.getByText("02 5550 0101")).toBeTruthy();
      expect(asked()).toEqual(["/api/organiser/weddings/w1/directory/LA/contact"]);
    },
  );

  it("say that they are loading until they land", async () => {
    let land: (res: Response) => void = () => {};
    contact = () => new Promise((resolve) => (land = resolve));
    browse();
    const dialog = await open();
    expect(dialog.getByText("Loading contact details…")).toBeTruthy();
    land(json({ contact: { email: "hello@acme.example", phone: null } }));
    expect(await dialog.findByText("hello@acme.example")).toBeTruthy();
    expect(dialog.queryByText("Loading contact details…")).toBeNull();
  });

  it("say so when they didn't load, and are asked for again on request", async () => {
    contact = () => json({ error: "nope" }, 500);
    browse();
    const dialog = await open();
    expect(await dialog.findByText(FAILED)).toBeTruthy();
    contact = () => json({ contact: { email: null, phone: "02 5550 0101" } });
    const again = dialog.getByRole("button", { name: "Try again" });
    again.focus();
    fireEvent.click(again);
    expect(await dialog.findByText("02 5550 0101")).toBeTruthy();
    expect(dialog.queryByText(FAILED)).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  it("say so when the vendor has given none", async () => {
    contact = () => json({ contact: { email: null, phone: null } });
    browse();
    const dialog = await open();
    expect(
      await dialog.findByText("This vendor hasn't given an email or phone number."),
    ).toBeTruthy();
  });

  it("are asked for once for each listing while they are fresh, then again", async () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    contact = (id) => json({ contact: { email: `${id}@example.com`, phone: null } });
    const first = browse();
    const acme = await open();
    await acme.findByText("LA@example.com");
    close(acme);
    const quartet = await open("Quiet Quartet");
    await quartet.findByText("LB@example.com");
    close(quartet);
    await (await open()).findByText("LA@example.com");
    first.unmount();
    browse();
    await (await open()).findByText("LA@example.com");
    expect(asked().map((path) => path.split("/").at(-2))).toEqual(["LA", "LB"]);
    cleanup();
    vi.setSystemTime(epochMilliseconds() + 61_000);
    browse();
    await (await open()).findByText("LA@example.com");
    expect(asked()).toHaveLength(3);
  });

  it("are asked for once when the listing is opened again before they land", async () => {
    let land: (res: Response) => void = () => {};
    contact = () => new Promise((resolve) => (land = resolve));
    browse();
    close(await open());
    const dialog = await open();
    land(json({ contact: { email: "hello@acme.example", phone: null } }));
    expect(await dialog.findByText("hello@acme.example")).toBeTruthy();
    expect(asked()).toHaveLength(1);
  });

  it("go to sign in when the session has ended", async () => {
    contact = () => json({ error: "unauthorized" }, 401);
    browse();
    await open();
    await waitFor(() => expect(redirect).toHaveBeenCalled());
  });
});
