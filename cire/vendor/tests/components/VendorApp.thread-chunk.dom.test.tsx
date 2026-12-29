import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";

const { threadRequested } = vi.hoisted(() => ({ threadRequested: vi.fn() }));

vi.mock("../../src/components/VendorEnquiryThread", () => {
  threadRequested();
  return { default: () => null };
});

vi.mock("@shared/rp-auth/solid", () => ({
  AuthProvider: (props: any) => props.children,
  useAuth: () => ({
    session: () => ({ profile: { id: "p1" } }),
    activeProfileId: () => "p-vendor",
    authFetch: vi.fn(),
    logout: vi.fn(),
    sessionError: () => null,
    refresh: vi.fn(),
  }),
}));
vi.mock("../../src/lib/vendor-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/vendor-store")>()),
  listMyOrgs: vi.fn().mockResolvedValue([]),
  fetchListing: vi.fn().mockResolvedValue({ listing: null, canEdit: true }),
}));
vi.mock("../../src/lib/enquiries-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/enquiries-store")>()),
  listEnquiries: vi.fn().mockResolvedValue({ enquiries: [], nextCursor: null }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: vi.fn(),
  signOutToLogin: vi.fn(async () => {}),
}));

import VendorApp from "../../src/components/VendorApp";

afterEach(() => {
  cleanup();
  history.replaceState(null, "", "/");
});

it("fetches the thread's chunk when the enquiries view shows, not before", async () => {
  render(() => <VendorApp />);
  expect(await screen.findByText("No organisations yet")).toBeInTheDocument();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(threadRequested).not.toHaveBeenCalled();

  history.replaceState(null, "", "/#/enquiries");
  window.dispatchEvent(new HashChangeEvent("hashchange"));

  await waitFor(() => expect(threadRequested).toHaveBeenCalledOnce());
  expect(document.querySelector("[data-panel='enquiries:inbox']")).not.toBeNull();
});
