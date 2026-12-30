import { toast } from "@shared/toast";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION, dashboardFetch } = await import("../test-support/dashboard");
  const { heldListingFetch } = await import("../test-support/held-listing-api");
  const authFetch = (input: RequestInfo | URL, init?: RequestInit) =>
    /\/listing(\/|$)/.test(new URL(String(input)).pathname)
      ? heldListingFetch(input, init)
      : dashboardFetch(input);
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch,
      logout: async () => {},
      sessionError: () => null,
      refresh: async () => SESSION,
    }),
  };
});
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => {},
  signOutToLogin: async () => {},
}));

vi.mock("@shared/toast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/toast")>()),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("../../src/lib/touch-feedback", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/touch-feedback")>()),
  haptic: vi.fn(),
}));

import { loadAvailabilityPanel, loadBillingPanel } from "../../src/components/OrgView";
import VendorApp from "../../src/components/VendorApp";
import { haptic } from "../../src/lib/touch-feedback";
import { holdNext, resetHeld } from "../test-support/held-listing-api";
import { api, photo, resetApi, sentTo, stored } from "../test-support/listing-api";

beforeAll(async () => {
  await Promise.all([loadAvailabilityPanel(), loadBillingPanel()]);
});
beforeEach(() => {
  resetApi();
  resetHeld();
  history.replaceState(null, "", "/#/orgs/org_rosewood");
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  history.replaceState(null, "", "/");
});

const picker = () => screen.findByLabelText("Add photos", {}, { timeout: 5_000 });
const shown = async () =>
  within(await screen.findByRole("list", { name: "Photos" }))
    .getAllByRole("img")
    .map((img) => new URL((img as HTMLImageElement).src).pathname.split("/").at(-1));
const file = (name: string) => new File(["1"], name, { type: "image/jpeg" });
const leave = async () => {
  fireEvent.click(screen.getByRole("button", { name: "← All organisations" }));
  await screen.findByRole("button", { name: /Hunter Florals/ });
};
const comeBack = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /Rosewood Barn/ }));
  await screen.findByRole("heading", { name: "Photos" }, { timeout: 5_000 });
};
const said = () =>
  screen
    .queryAllByRole("alert")
    .map((notice) => notice.textContent?.replace(/^(Error|Warning): /, ""));
const AWAY = "Someone at your organisation deleted this listing while you were away.";

describe("a save answered after the vendor has left", () => {
  it("is said to be saved", async () => {
    api.listing = stored();
    render(() => <VendorApp />);
    await picker();
    const answer = holdNext("PUT /listing");
    fireEvent.click(screen.getByRole("button", { name: "Save listing" }));
    await leave();
    await answer();

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing saved"));
    expect(haptic).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith("commit");
  });
});

describe("a listing a colleague deleted while the vendor was away", () => {
  const pickTwo = async () => {
    const answer = holdNext("POST /photos");
    fireEvent.change(await picker(), { target: { files: [file("arch.jpg"), file("table.jpg")] } });
    await waitFor(() => expect(sentTo("POST /photos")).toHaveLength(1));
    return answer;
  };

  it("is said once to have gone, with the files that were not added", async () => {
    api.listing = stored({ photos: [photo("a")] });
    render(() => <VendorApp />);
    const answer = await pickTwo();
    await leave();
    api.listing = null;
    await answer();
    await comeBack();
    await waitFor(() => expect(said()).toEqual([`${AWAY} “table.jpg” wasn't added.`]));

    await leave();
    await comeBack();
    await screen.findByText("Save your listing first, then add photos.");
    expect(said()).toEqual([]);
  });

  it("is said to have gone when the vendor left nothing on its way", async () => {
    api.listing = stored({ photos: [photo("a")] });
    render(() => <VendorApp />);
    await picker();
    await leave();
    api.listing = null;
    await comeBack();

    await waitFor(() => expect(said()).toEqual([AWAY]));
  });

  it("gives its files to no listing made in its place, whose own photos show", async () => {
    api.listing = stored({ photos: [photo("a")] });
    render(() => <VendorApp />);
    const answer = await pickTwo();
    await leave();
    api.listing = stored({ id: "dv_other", photos: [photo("b")] });
    await comeBack();
    await waitFor(async () => expect(await shown()).toEqual(["dvp_b"]));
    expect(said()).toEqual([`${AWAY} “arch.jpg” and “table.jpg” weren't added.`]);
    const reads = sentTo("GET /listing").length;
    await answer();

    await waitFor(() => expect(sentTo("GET /listing")).toHaveLength(reads + 1));
    expect(sentTo("POST /photos")).toHaveLength(1);
    expect(await shown()).toEqual(["dvp_b"]);
  });
});

describe("a listing that goes after the vendor has come back", () => {
  it("is said to have gone on the page that is open now", async () => {
    api.listing = stored({ photos: [photo("a")] });
    render(() => <VendorApp />);
    await picker();
    await leave();
    await comeBack();
    await picker();
    api.listing = null;
    fireEvent.change(await picker(), { target: { files: [file("arch.jpg")] } });

    await screen.findByText("Save your listing first, then add photos.");
    expect(said()).toEqual([
      "Someone at your organisation deleted this listing, so nothing was saved. Save again to make a new one.",
    ]);
  });

  it("is not left on the page when the vendor's own delete was on its way", async () => {
    const mine = stored({ photos: [photo("a")] });
    api.listing = mine;
    render(() => <VendorApp />);
    await picker();
    const answer = holdNext("DELETE /listing");
    fireEvent.click(screen.getByRole("button", { name: "Delete listing" }));
    await screen.findByRole("heading", { name: "Delete this listing?" });
    fireEvent.click(screen.getByRole("button", { name: "Delete listing" }));
    await waitFor(() => expect(sentTo("DELETE /listing")).toHaveLength(1));
    api.listing = mine;
    await leave();
    await comeBack();
    await picker();
    api.listing = null;
    void answer();

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing deleted"));
    await screen.findByText("Save your listing first, then add photos.");
    expect(screen.getByRole("textbox", { name: /^Name/ })).toHaveValue("");
    expect(said()).toEqual([]);
  });

  it("is not shown from an answer the vendor's own delete overtook", async () => {
    const mine = stored({ photos: [photo("a")] });
    api.listing = mine;
    render(() => <VendorApp />);
    await picker();
    const deleted = holdNext("DELETE /listing");
    fireEvent.click(screen.getByRole("button", { name: "Delete listing" }));
    await screen.findByRole("heading", { name: "Delete this listing?" });
    fireEvent.click(screen.getByRole("button", { name: "Delete listing" }));
    await waitFor(() => expect(sentTo("DELETE /listing")).toHaveLength(1));
    api.listing = mine;
    await leave();
    const reads = sentTo("GET /listing").length;
    const read = holdNext("GET /listing");
    fireEvent.click(await screen.findByRole("button", { name: /Rosewood Barn/ }));
    await waitFor(() => expect(sentTo("GET /listing")).toHaveLength(reads + 1));
    api.listing = null;
    void deleted();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing deleted"));
    await read();

    await screen.findByText("Save your listing first, then add photos.");
    expect(said()).toEqual([]);
  });
});
