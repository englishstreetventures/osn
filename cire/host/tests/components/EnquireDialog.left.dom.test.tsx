import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
const { failure } = vi.hoisted(() => ({ failure: vi.fn() }));
vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: failure } }));

import EnquireDialog from "../../src/components/EnquireDialog";
import {
  __resetDirectoryCache,
  freshDirectoryPage,
  setFreshDirectoryPage,
} from "../../src/lib/directory-store";
import { __resetEnquiriesCache } from "../../src/lib/enquiries-store";
import { ENQUIRY_PRIVACY_NOTE } from "../../src/lib/enquiry-privacy";
import {
  __resetVendorsCache,
  hasCachedVendors,
  setCachedVendors,
} from "../../src/lib/vendors-store";
import { vendorRow } from "../test-support/vendor-budget-server";
import { json } from "../test-support/vendor-days";

const GONE = "This vendor is no longer on Cire.";
const NOTHING_SENT = "Nothing was sent: this vendor is no longer on Cire.";

let reach: () => Response;
let send: () => Response | Promise<Response>;
const onListingGone = vi.fn();
const [shown, setShown] = createSignal(true);

beforeEach(() => {
  setCachedVendors("wed_1", [vendorRow({ directoryVendorId: "dv_1" })]);
  setFreshDirectoryPage("wed_1", { listings: [], total: 0 });
  reach = () => json({ listing: { repliesByEmail: true, canReceive: true }, mustWait: null });
  send = () => json({ error: "enquiry_not_found" }, 404);
  authFetch.mockImplementation(async (url: string) => (url.endsWith("/reach") ? reach() : send()));
});
afterEach(() => {
  cleanup();
  setShown(true);
  __resetDirectoryCache();
  __resetEnquiriesCache();
  __resetVendorsCache();
  vi.clearAllMocks();
});

const box = () => screen.getByRole("textbox", { name: "Your message" });
const sendButton = () => screen.getByRole("button", { name: /^Send/ });
const open = () =>
  render(() => (
    <EnquireDialog
      open={shown()}
      weddingId="wed_1"
      directoryVendorId="dv_1"
      category="florals"
      vendorName="Blue Roses"
      onListingGone={onListingGone}
      onClose={() => setShown(false)}
    />
  ));
const write = () => {
  fireEvent.input(box(), { target: { value: "Are you free in March?" } });
  sendButton().focus();
  fireEvent.click(sendButton());
};
const listsAreStale = () => {
  expect(hasCachedVendors("wed_1")).toBe(false);
  expect(freshDirectoryPage("wed_1")).toBeNull();
};

describe("an enquiry to a vendor who has left Cire", () => {
  it.each(["enquiry_not_found", "listing_not_found"])(
    "says so in the dialog and takes no more, with nothing to try again: %s",
    async (error) => {
      send = () => json({ error }, 404);
      open();
      await screen.findByText(/replies by email/);
      write();
      expect(await screen.findByRole("alert")).toHaveTextContent(NOTHING_SENT);
      expect(box()).toHaveValue("Are you free in March?");
      expect(box()).toBeDisabled();
      expect(sendButton()).toBeDisabled();
      expect(box()).toHaveAccessibleDescription(`${NOTHING_SENT} ${ENQUIRY_PRIVACY_NOTE}`);
      expect(screen.queryByText(/replies by email/)).toBeNull();
      expect(failure).not.toHaveBeenCalled();
      expect(onListingGone).toHaveBeenCalledWith("dv_1");
      listsAreStale();
    },
  );

  it("says so in a toast once the dialog is shut", async () => {
    let land: (res: Response) => void = () => {};
    send = () => new Promise((resolve) => (land = resolve));
    open();
    write();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    flush();
    land(json({ error: "enquiry_not_found" }, 404));
    await waitFor(() => expect(failure).toHaveBeenCalledWith(NOTHING_SENT));
    listsAreStale();
  });

  it("says so as it opens, before anything is written", async () => {
    reach = () => json({ error: "listing_not_found" }, 404);
    open();
    expect(await screen.findByText(GONE)).toBeInTheDocument();
    expect(box()).toBeDisabled();
    expect(onListingGone).toHaveBeenCalledWith("dv_1");
    listsAreStale();
  });

  it("is not what a wedding that cannot be read is told", async () => {
    reach = send = () => json({ error: "wedding_not_found" }, 404);
    open();
    write();
    await waitFor(() => expect(failure).toHaveBeenCalled());
    expect(screen.queryByText(/no longer on Cire/)).toBeNull();
    expect(box()).toBeEnabled();
    expect(onListingGone).not.toHaveBeenCalled();
    expect(hasCachedVendors("wed_1")).toBe(true);
  });
});
