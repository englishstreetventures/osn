import { proseLinkClass } from "@cire/ui/button";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

let mockSession: { profileId: string } | null = { profileId: "usr_1" };
let mockFetchClaimPreview: () => Promise<{ directoryVendorId: string; name: string } | null> = () =>
  Promise.resolve({ directoryVendorId: "d1", name: "Preview Co" });
let mockConsumeClaim: () => Promise<unknown> = () => Promise.resolve();
const signInMock = vi.fn();

vi.mock("@shared/rp-auth/solid", () => ({
  AuthProvider: (props: { children: JSX.Element }) => props.children,
  useAuth: () => ({
    session: () => mockSession,
    authFetch: vi.fn(),
    signIn: signInMock,
  }),
}));

vi.mock("../../src/lib/vendor-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/vendor-store")>()),
  fetchClaimPreview: (...args: any[]) => mockFetchClaimPreview(...(args as [])),
  consumeClaim: (...args: any[]) => mockConsumeClaim(...(args as [])),
  listMyOrgs: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../src/components/OrgPicker", () => ({
  default: (props: {
    onPick: (org: {
      id: string;
      name: string;
      handle: string;
      description: null;
      avatarUrl: null;
      ownerId: string;
      createdAt: string;
      updatedAt: string;
    }) => void;
  }) => (
    <button
      type="button"
      data-testid="mock-org-picker"
      onClick={() =>
        props.onPick({
          id: "org1",
          name: "Test Org",
          handle: "test-org",
          description: null,
          avatarUrl: null,
          ownerId: "p1",
          createdAt: "2024-01-01T00:00:00Z",
          updatedAt: "2024-01-01T00:00:00Z",
        })
      }
    >
      Pick Org
    </button>
  ),
}));

import type { JSX } from "@solidjs/web";

import ClaimApp from "../../src/components/ClaimApp";

function renderClaim(token = "tok-test") {
  history.replaceState(null, "", `/claim?token=${token}`);
  return render(() => <ClaimApp />);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/claim");
  sessionStorage.clear();
  signInMock.mockReset();
  mockSession = { profileId: "usr_1" };
  mockFetchClaimPreview = () => Promise.resolve({ directoryVendorId: "d1", name: "Preview Co" });
  mockConsumeClaim = () => Promise.resolve();
});

describe("ClaimApp", () => {
  it("previews the invited listing name and strips the token from the URL", async () => {
    renderClaim("abc123");
    await waitFor(() => expect(screen.getByText(/Preview Co/)).toBeInTheDocument());
    expect(window.location.search).not.toContain("abc123");
    expect(window.location.pathname).toBe("/claim/");
  });

  it("shows only that it is checking while the preview is out, then the listing", async () => {
    let answer: (preview: { directoryVendorId: string; name: string }) => void = () => {};
    mockFetchClaimPreview = () => new Promise((resolve) => (answer = resolve));
    renderClaim("held-token");

    expect(await screen.findByText("Checking invite…")).toBeInTheDocument();
    expect(screen.queryByText(/you've been invited to claim/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/no longer valid/i)).not.toBeInTheDocument();

    answer({ directoryVendorId: "d1", name: "Preview Co" });
    await waitFor(() => expect(screen.getByText("Preview Co")).toBeInTheDocument());
    expect(screen.queryByText("Checking invite…")).not.toBeInTheDocument();
  });

  it("never calls a preview it could not read a dead link, and keeps the token", async () => {
    let fail: (error: Error) => void = () => {};
    mockFetchClaimPreview = () => new Promise((_, reject) => (fail = reject));
    renderClaim("offline-token");
    expect(await screen.findByText("Checking invite…")).toBeInTheDocument();

    fail(new TypeError("Failed to fetch"));
    await waitFor(() => expect(screen.queryByText("Checking invite…")).not.toBeInTheDocument());
    expect(screen.queryByText(/no longer valid/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/you've been invited to claim/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("mock-org-picker")).not.toBeInTheDocument();
    expect(sessionStorage.getItem("cire.vendor.claim-token")).toBe("offline-token");
  });

  it("calls a visit with no token a dead link without asking the API", async () => {
    const seen: string[] = [];
    mockFetchClaimPreview = ((token: string) => {
      seen.push(token);
      return Promise.resolve({ directoryVendorId: "d1", name: "Preview Co" });
    }) as typeof mockFetchClaimPreview;
    history.replaceState(null, "", "/claim");
    render(() => <ClaimApp />);

    await waitFor(() => expect(screen.getByText(/no longer valid/i)).toBeInTheDocument());
    expect(seen).toEqual([]);
    expect(screen.queryByText("Preview Co")).not.toBeInTheDocument();
  });

  it("null preview → shows generic 'no longer valid' message, hides listing preview", async () => {
    mockFetchClaimPreview = () => Promise.resolve(null);
    renderClaim("expired-token");

    await waitFor(() => expect(screen.getByText(/no longer valid/i)).toBeInTheDocument());

    expect(screen.queryByText(/Preview Co/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("mock-org-picker")).not.toBeInTheDocument();
    expect(screen.queryByText(/you've been invited to claim/i)).not.toBeInTheDocument();
  });

  it("an org that already owns a listing → explains, keeps the token, picker stays", async () => {
    const { OrgHasListingError } = await import("../../src/lib/vendor-store");
    mockConsumeClaim = () => Promise.reject(new OrgHasListingError());

    renderClaim("valid-token");
    await waitFor(() => expect(screen.getByTestId("mock-org-picker")).toBeInTheDocument());
    screen.getByTestId("mock-org-picker").click();

    await waitFor(() =>
      expect(screen.getByText(/already has a directory listing/i)).toBeInTheDocument(),
    );
    const edit = screen.getByRole("link", { name: /edit test org's listing/i });
    expect(edit).toHaveAttribute("href", "/#/orgs/org1");
    expect(edit.className).toBe(proseLinkClass());
    expect(screen.queryByText(/no longer valid/i)).not.toBeInTheDocument();
    expect(sessionStorage.getItem("cire.vendor.claim-token")).toBe("valid-token");
    expect(screen.getByTestId("mock-org-picker")).toBeInTheDocument();
  });

  it("after an org-has-listing refusal, picking again clears the notice and claims", async () => {
    const { OrgHasListingError } = await import("../../src/lib/vendor-store");
    let calls = 0;
    mockConsumeClaim = () =>
      ++calls === 1
        ? Promise.reject(new OrgHasListingError())
        : Promise.resolve({ id: "l1", ownerOrgId: "org1", name: "N", categories: [] });

    renderClaim("valid-token");
    await waitFor(() => expect(screen.getByTestId("mock-org-picker")).toBeInTheDocument());
    screen.getByTestId("mock-org-picker").click();
    await waitFor(() =>
      expect(screen.getByText(/already has a directory listing/i)).toBeInTheDocument(),
    );

    screen.getByTestId("mock-org-picker").click();
    await waitFor(() => expect(calls).toBe(2));
    await waitFor(() =>
      expect(screen.queryByText(/already has a directory listing/i)).not.toBeInTheDocument(),
    );
    expect(sessionStorage.getItem("cire.vendor.claim-token")).toBeNull();
  });

  it("consumeClaim error → shows generic message, does NOT leak raw error text", async () => {
    mockConsumeClaim = () => Promise.reject(new Error("token abc123 already consumed"));

    renderClaim("valid-token");

    await waitFor(() => expect(screen.getByTestId("mock-org-picker")).toBeInTheDocument());

    screen.getByTestId("mock-org-picker").click();

    await waitFor(() => expect(screen.getByText(/no longer valid/i)).toBeInTheDocument());

    expect(document.body.textContent).not.toContain("abc123");
    expect(document.body.textContent).not.toContain("already consumed");
  });

  it("null session → sign-in control shown, OrgPicker not shown", async () => {
    mockSession = null;
    renderClaim("valid-token");

    const button = await waitFor(() =>
      screen.getByRole("button", { name: /Continue with musubi/i }),
    );
    expect(screen.queryByTestId("mock-org-picker")).not.toBeInTheDocument();

    button.click();
    expect(signInMock).toHaveBeenCalledWith(`${window.location.origin}/claim/`);
  });

  it("presses 'Continue with musubi' as the sign-in page does: once, then connecting", async () => {
    mockSession = null;
    renderClaim("valid-token");
    const button = await waitFor(() =>
      screen.getByRole("button", { name: "Continue with musubi" }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("");

    button.click();
    flush();
    expect(button).toHaveTextContent("Connecting to musubi…");
    expect(screen.getByRole("status")).toHaveTextContent("Connecting to musubi…");
    button.click();
    flush();
    expect(signInMock).toHaveBeenCalledTimes(1);

    const restore = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(restore, "persisted", { value: true });
    window.dispatchEvent(restore);
    flush();
    expect(button).toHaveTextContent("Continue with musubi");
    button.click();
    flush();
    expect(signInMock).toHaveBeenCalledTimes(2);
  });

  it("recovers the parked token when returning from sign-in with no ?token", async () => {
    sessionStorage.setItem("cire.vendor.claim-token", "parked-token");
    const seen: string[] = [];
    mockFetchClaimPreview = ((token: string) => {
      seen.push(token);
      return Promise.resolve({ directoryVendorId: "d1", name: "Preview Co" });
    }) as typeof mockFetchClaimPreview;

    history.replaceState(null, "", "/claim");
    render(() => <ClaimApp />);

    await waitFor(() => expect(screen.getByText(/Preview Co/)).toBeInTheDocument());
    expect(seen).toContain("parked-token");
  });

  it("drops the parked token when the claim is rejected", async () => {
    mockConsumeClaim = () => Promise.reject(new Error("spent"));
    renderClaim("spend-me");
    await waitFor(() => expect(screen.getByTestId("mock-org-picker")).toBeInTheDocument());

    screen.getByTestId("mock-org-picker").click();

    await waitFor(() => expect(sessionStorage.getItem("cire.vendor.claim-token")).toBeNull());
  });

  it("leaves the claimed listing for the dashboard and sends the vendor to that org", async () => {
    const claimed = {
      id: "dv1",
      ownerOrgId: "org1",
      name: "Preview Co",
      description: null,
      email: "hello@preview.example",
      phone: null,
      website: null,
      instagram: null,
      locationText: null,
      priceBand: null,
      priceMinMinor: null,
      priceMaxMinor: null,
      listed: "live",
      categories: ["venue"],
      createdAt: 1,
      updatedAt: 2,
    };
    mockConsumeClaim = () => Promise.resolve(claimed);
    renderClaim("good-token");
    await waitFor(() => expect(screen.getByTestId("mock-org-picker")).toBeInTheDocument());

    screen.getByTestId("mock-org-picker").click();

    await waitFor(() =>
      expect(JSON.parse(sessionStorage.getItem("cire.vendor.claimed-listing") ?? "null")).toEqual({
        orgId: "org1",
        listing: claimed,
      }),
    );
    expect(window.location.href).toMatch(/\/#\/orgs\/org1$/);
    expect(sessionStorage.getItem("cire.vendor.claim-token")).toBeNull();
  });
});
