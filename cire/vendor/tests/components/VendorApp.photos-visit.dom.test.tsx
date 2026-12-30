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

import { loadAvailabilityPanel, loadBillingPanel } from "../../src/components/OrgView";
import VendorApp from "../../src/components/VendorApp";
import { holdNext, refuseNext, resetHeld } from "../test-support/held-listing-api";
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
  await picker();
};

describe("photos on their way when the vendor leaves the organisation", () => {
  it("still arrive, and are there on coming back with what was refused", async () => {
    api.listing = stored({ photos: [photo("a")] });
    render(() => <VendorApp />);
    const answer = holdNext("POST /photos");
    refuseNext("POST /photos", 415, "unsupported_image_type");
    fireEvent.change(await picker(), {
      target: { files: [file("notes.jpg"), file("arch.jpg"), file("table.jpg")] },
    });
    await leave();
    await comeBack();
    expect(await shown()).toEqual(["dvp_a"]);
    expect(await screen.findByText("Adding 3 photos…")).toBeInTheDocument();

    await answer();
    await waitFor(async () => expect(await shown()).toHaveLength(3));
    expect(api.listing.photos).toHaveLength(3);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "“notes.jpg” isn't a JPEG, PNG or WebP photo.",
    );
  });

  it("say on coming back what was refused while the vendor was away", async () => {
    api.listing = stored({ photos: [photo("a")] });
    render(() => <VendorApp />);
    const answer = holdNext("POST /photos");
    refuseNext("POST /photos", 415, "unsupported_image_type");
    fireEvent.change(await picker(), { target: { files: [file("notes.jpg")] } });
    await leave();
    await answer();
    await comeBack();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "“notes.jpg” isn't a JPEG, PNG or WebP photo.",
    );
  });
});

describe("a listing opened a second time", () => {
  it("shows the photos as the API now has them", async () => {
    api.listing = stored({ photos: [photo("a")] });
    render(() => <VendorApp />);
    await picker();
    await leave();
    api.listing.photos = [photo("b", "Long tables"), photo("a")];
    await comeBack();

    await waitFor(async () => expect(await shown()).toEqual(["dvp_b", "dvp_a"]));
  });

  it("has the description that was being typed as the vendor left", async () => {
    api.listing = stored({ photos: [photo("a")] });
    render(() => <VendorApp />);
    await picker();
    fireEvent.input(screen.getByRole("textbox", { name: "Describe this photo" }), {
      target: { value: "The barn at dusk" },
    });
    await leave();
    await waitFor(() => expect(sentTo("PATCH /photos")).toEqual([{ altText: "The barn at dusk" }]));
    await comeBack();

    expect(screen.getByRole("textbox", { name: "Describe this photo" })).toHaveValue(
      "The barn at dusk",
    );
  });
});
