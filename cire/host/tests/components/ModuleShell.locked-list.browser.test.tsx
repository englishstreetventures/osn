import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch, listLoaded, enquiriesLoaded } = vi.hoisted(() => ({
  authFetch: vi.fn(),
  listLoaded: vi.fn(),
  enquiriesLoaded: vi.fn(),
}));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));
vi.mock("../../src/components/VendorsView", () => {
  listLoaded();
  return { default: () => <p>The vendor list</p> };
});
vi.mock("../../src/components/EnquiriesView", () => {
  enquiriesLoaded();
  return { default: () => <p>The enquiries</p> };
});

import { __resetDirectoryCache } from "../../src/lib/directory-store";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";

afterEach(() => {
  cleanup();
  __resetDirectoryCache();
  authFetch.mockReset();
});

it("loads the vendor list's code for a plan that has it, and not for a pointer on its locked tab", async () => {
  routeFetch(authFetch, {});
  const shown = renderOrganiserPage({ module: "vendors", sub: "browse", tier: "gold" });
  const tab = screen.getByRole("tab", { name: "My vendors" });
  await userEvent.hover(tab);
  await userEvent.click(tab);
  expect(await screen.findByText("Included with Crimson")).toBeTruthy();
  await userEvent.hover(screen.getByRole("tab", { name: "Enquiries" }));
  await waitFor(() => expect(enquiriesLoaded).toHaveBeenCalled());
  expect(listLoaded).not.toHaveBeenCalled();
  shown.setTier("crimson");
  expect(await screen.findByText("The vendor list")).toBeTruthy();
  await waitFor(() => expect(listLoaded).toHaveBeenCalledTimes(1));
});
