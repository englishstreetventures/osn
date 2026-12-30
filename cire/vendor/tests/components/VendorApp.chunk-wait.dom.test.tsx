import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";

const { never } = vi.hoisted(() => ({ never: () => new Promise<never>(() => {}) }));
vi.mock("../../src/components/AvailabilityPanel", never);
vi.mock("../../src/components/BillingPanel", never);
vi.mock("../../src/components/VendorEnquiryThread", never);
vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION, surfacesFetch } = await import("../test-support/dashboard");
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch: surfacesFetch,
      logout: async () => {},
      sessionError: () => null,
      refresh: async () => SESSION,
    }),
  };
});

import VendorApp from "../../src/components/VendorApp";
import { ENQUIRY, ORGS } from "../test-support/dashboard";

afterEach(() => {
  cleanup();
  history.replaceState(null, "", "/");
});

const hollowBeside = (status: HTMLElement) =>
  status.nextElementSibling?.querySelectorAll("[data-skeleton-outline] [data-skeleton-run]").length;

it.each([
  ["availability", "Loading calendar…"],
  ["billing", "Loading billing…"],
])(
  "draws a hollow card under the organisation's name while the %s view's code is fetched",
  async (pane, said) => {
    history.replaceState(null, "", `/#/orgs/${ORGS[0]!.id}/${pane}`);
    render(() => <VendorApp />);
    expect(await screen.findByRole("heading", { name: ORGS[0]!.name })).toBeTruthy();
    expect(hollowBeside(await screen.findByText(said))).toBeGreaterThan(0);
  },
);

it("draws a hollow card while the enquiry's code is fetched", async () => {
  history.replaceState(null, "", "/#/enquiries");
  render(() => <VendorApp />);
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(ENQUIRY.weddingName) }));
  expect(hollowBeside(await screen.findByText("Loading enquiry…"))).toBeGreaterThan(0);
});
