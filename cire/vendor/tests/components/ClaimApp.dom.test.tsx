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
type Preview = { directoryVendorId: string; name: string };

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

const CLAIM_FAILED =
  "Your claim didn't go through. Your invite still works, so pick the organisation again.";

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

  describe("an invite the page could not read", () => {
    const UNREAD = "We couldn't open your invite.";
    const notice = () => screen.getByRole("alert").closest("div.flex");
    const tryAgain = () => screen.getByRole("button", { name: "Try again" });

    function reads() {
      const asked: string[] = [];
      let settle: { land: (preview: Preview | null) => void; fail: (error: Error) => void };
      mockFetchClaimPreview = ((token: string) => {
        asked.push(token);
        return new Promise<Preview | null>((land, fail) => (settle = { land, fail }));
      }) as typeof mockFetchClaimPreview;
      return {
        asked,
        land: (preview: Preview | null) => settle.land(preview),
        fail: (error: Error) => settle.fail(error),
      };
    }

    it("is told to the reader with one action, and the link is kept", async () => {
      const read = reads();
      renderClaim("offline-token");
      expect(await screen.findByText("Checking invite…")).toBeInTheDocument();
      read.fail(new TypeError("Failed to fetch"));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        /^Error: We couldn't open your invite\.$/,
      );
      expect(tryAgain()).toBeInTheDocument();
      expect(screen.queryByText("Checking invite…")).not.toBeInTheDocument();
      expect(screen.queryByText(/no longer valid/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/you've been invited to claim/i)).not.toBeInTheDocument();
      expect(screen.queryByTestId("mock-org-picker")).not.toBeInTheDocument();
      expect(sessionStorage.getItem("cire.vendor.claim-token")).toBe("offline-token");
    });

    it("keeps its notice and its button's focus while it reads again, and says a second failure afresh", async () => {
      const read = reads();
      renderClaim("offline-token");
      await screen.findByText("Checking invite…");
      read.fail(new TypeError("Failed to fetch"));
      await screen.findByRole("alert");
      const button = tryAgain();
      const box = notice();
      const words = screen.getByText(UNREAD);
      button.focus();
      button.click();
      await waitFor(() => expect(button).toHaveAccessibleName("Checking…"));
      expect(document.activeElement).toBe(button);
      expect(notice()).toBe(box);
      expect(screen.getByText(UNREAD)).toBe(words);
      expect(screen.queryByText("Checking invite…")).not.toBeInTheDocument();
      button.click();
      expect(read.asked).toEqual(["offline-token", "offline-token"]);

      read.fail(new Error("Internal error"));
      await waitFor(() => expect(button).toHaveAccessibleName("Try again"));
      expect(document.activeElement).toBe(button);
      expect(notice()).toBe(box);
      expect(screen.getByText(UNREAD)).not.toBe(words);
      expect(sessionStorage.getItem("cire.vendor.claim-token")).toBe("offline-token");
    });

    it("gives focus to the invite when it arrives", async () => {
      const read = reads();
      renderClaim("offline-token");
      await screen.findByText("Checking invite…");
      read.fail(new TypeError("Failed to fetch"));
      await screen.findByRole("alert");
      tryAgain().focus();
      tryAgain().click();
      read.land({ directoryVendorId: "d1", name: "Preview Co" });
      const name = await screen.findByText("Preview Co");
      await waitFor(() => expect(document.activeElement).toContainElement(name));
      expect(document.activeElement).toHaveTextContent(/^You've been invited to claimPreview Co$/);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    });

    it("leaves focus where the reader has moved it", async () => {
      const read = reads();
      const elsewhere = document.createElement("button");
      document.body.append(elsewhere);
      renderClaim("offline-token");
      await screen.findByText("Checking invite…");
      read.fail(new TypeError("Failed to fetch"));
      await screen.findByRole("alert");
      tryAgain().click();
      elsewhere.focus();
      read.land({ directoryVendorId: "d1", name: "Preview Co" });
      await screen.findByText("Preview Co");
      expect(document.activeElement).toBe(elsewhere);
      elsewhere.remove();
    });

    it("gives focus to the notice when the link turns out to be dead", async () => {
      const read = reads();
      renderClaim("offline-token");
      await screen.findByText("Checking invite…");
      read.fail(new TypeError("Failed to fetch"));
      await screen.findByRole("alert");
      tryAgain().focus();
      tryAgain().click();
      read.land(null);
      const dead = await screen.findByText(/no longer valid/i);
      await waitFor(() => expect(document.activeElement).toContainElement(dead));
      expect(screen.getByRole("alert")).toHaveTextContent(/no longer valid/i);
      expect(screen.queryByText(UNREAD)).not.toBeInTheDocument();
      expect(sessionStorage.getItem("cire.vendor.claim-token")).toBeNull();
    });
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

  it("null preview → shows generic 'no longer valid' message, hides listing preview, forgets the token", async () => {
    mockFetchClaimPreview = () => Promise.resolve(null);
    renderClaim("expired-token");

    await waitFor(() => expect(screen.getByText(/no longer valid/i)).toBeInTheDocument());
    expect(sessionStorage.getItem("cire.vendor.claim-token")).toBeNull();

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

  it("a member who is not an admin → says an admin has to claim it, and keeps the token", async () => {
    mockConsumeClaim = () => Promise.reject(new Error("forbidden"));
    renderClaim("valid-token");
    await waitFor(() => expect(screen.getByTestId("mock-org-picker")).toBeInTheDocument());
    screen.getByTestId("mock-org-picker").click();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "An admin of Test Org has to claim this listing.",
    );
    expect(screen.queryByText(/no longer valid/i)).not.toBeInTheDocument();
    expect(sessionStorage.getItem("cire.vendor.claim-token")).toBe("valid-token");

    mockConsumeClaim = () =>
      Promise.resolve({ id: "l1", ownerOrgId: "org1", name: "N", categories: [] });
    screen.getByTestId("mock-org-picker").click();
    await waitFor(() => expect(sessionStorage.getItem("cire.vendor.claim-token")).toBeNull());
    expect(screen.queryByText(/has to claim this listing/)).not.toBeInTheDocument();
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

  it.each([
    ["the API fails", new Error("Internal error"), CLAIM_FAILED],
    ["there are too many tries", new Error("Too many requests"), CLAIM_FAILED],
    [
      "the reader is not in the organisation",
      new Error("not_org_member"),
      "You don't have access to that organisation.",
    ],
  ])("when %s → says so, and keeps the token, the listing and the picker", async (_, err, said) => {
    mockConsumeClaim = () => Promise.reject(err);
    renderClaim("valid-token");
    await waitFor(() => expect(screen.getByTestId("mock-org-picker")).toBeInTheDocument());
    screen.getByTestId("mock-org-picker").click();

    expect(await screen.findByRole("alert")).toHaveTextContent(said);
    expect(screen.queryByText(/no longer valid/i)).not.toBeInTheDocument();
    expect(sessionStorage.getItem("cire.vendor.claim-token")).toBe("valid-token");
    expect(screen.getByText("Preview Co")).toBeInTheDocument();

    mockConsumeClaim = () =>
      Promise.resolve({ id: "l1", ownerOrgId: "org1", name: "N", categories: [] });
    screen.getByTestId("mock-org-picker").click();
    await waitFor(() => expect(sessionStorage.getItem("cire.vendor.claim-token")).toBeNull());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("when the answer to a claim is lost → does not call it failed, links to Listings, and keeps the token, the listing and the picker", async () => {
    const { ClaimAnswerLostError } = await import("../../src/lib/vendor-store");
    mockConsumeClaim = () => Promise.reject(new ClaimAnswerLostError());
    renderClaim("valid-token");
    (await screen.findByTestId("mock-org-picker")).click();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^Warning: We couldn't tell whether your claim went through\. Check your listings before you try again\.$/,
    );
    const listings = screen.getByRole("link", { name: "Check your listings" });
    expect(listings).toHaveAttribute("href", "/");
    expect(listings.className).toBe(proseLinkClass());
    expect(sessionStorage.getItem("cire.vendor.claim-token")).toBe("valid-token");
    expect(screen.getByText("Preview Co")).toBeInTheDocument();

    mockConsumeClaim = () =>
      Promise.resolve({ id: "l1", ownerOrgId: "org1", name: "N", categories: [] });
    screen.getByTestId("mock-org-picker").click();
    await waitFor(() => expect(sessionStorage.getItem("cire.vendor.claim-token")).toBeNull());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("consumeClaim error → shows generic message, does NOT leak raw error text", async () => {
    mockConsumeClaim = () => Promise.reject(new Error("token abc123 already consumed"));

    renderClaim("valid-token");

    await waitFor(() => expect(screen.getByTestId("mock-org-picker")).toBeInTheDocument());

    screen.getByTestId("mock-org-picker").click();

    expect(await screen.findByRole("alert")).toHaveTextContent(CLAIM_FAILED);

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

  it("calls the link dead and drops the parked token when the API says the claim is not valid", async () => {
    mockConsumeClaim = () => Promise.reject(new Error("claim_invalid"));
    renderClaim("spend-me");
    await waitFor(() => expect(screen.getByTestId("mock-org-picker")).toBeInTheDocument());

    screen.getByTestId("mock-org-picker").click();

    await waitFor(() => expect(sessionStorage.getItem("cire.vendor.claim-token")).toBeNull());
    const notice = screen.getByRole("alert");
    expect(notice).toHaveTextContent(/no longer valid/i);
    expect(screen.queryByTestId("mock-org-picker")).not.toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toContainElement(notice));
  });

  it("does nothing for a press while a claim is out, and says one refusal at a time", async () => {
    const { OrgHasListingError } = await import("../../src/lib/vendor-store");
    const refuse: ((error: Error) => void)[] = [];
    mockConsumeClaim = () => new Promise((_, reject) => refuse.push(reject));
    renderClaim("valid-token");
    const org = await screen.findByTestId("mock-org-picker");
    org.click();
    org.click();
    flush();
    org.click();
    expect(refuse).toHaveLength(1);
    refuse[0]!(new Error("forbidden"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Warning: An admin of Test Org/);

    org.click();
    await waitFor(() => expect(refuse).toHaveLength(2));
    refuse[1]!(new OrgHasListingError());
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/already has a directory listing/),
    );
    org.click();
    await waitFor(() => expect(refuse).toHaveLength(3));
    refuse[2]!(new Error("Internal error"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(CLAIM_FAILED));
  });

  it("takes no second claim once one went through and the next page is on its way", async () => {
    let claims = 0;
    mockConsumeClaim = () => {
      claims += 1;
      return Promise.resolve({ id: "l1", ownerOrgId: "org1", name: "N", categories: [] });
    };
    renderClaim("valid-token");
    const org = await screen.findByTestId("mock-org-picker");
    org.click();
    await waitFor(() => expect(sessionStorage.getItem("cire.vendor.claim-token")).toBeNull());
    org.click();
    expect(claims).toBe(1);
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
