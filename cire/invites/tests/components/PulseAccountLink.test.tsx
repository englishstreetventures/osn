import { ACCOUNT_EMAIL_NOTICE } from "@cire/guest-email";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountLinkState, FamilyMember, SignedInAccount } from "../../src/components/types";

const authFetchMock = vi.fn();
const signInMock = vi.fn();

vi.mock("@shared/rp-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/rp-auth")>()),
  createAuthFetch: () => authFetchMock,
  startSignIn: (...args: unknown[]) => signInMock(...args),
}));

import { AuthExpiredError } from "@shared/rp-auth";

import { PulseAccountLink } from "../../src/components/PulseAccountLink";

const API = "http://api.test";
const ADA: FamilyMember = {
  guestId: "g-ada",
  firstName: "Ada",
  lastName: "Okafor",
  nickname: null,
  eventIds: [],
};
const ACCOUNT: SignedInAccount = {
  displayName: "Ada Okafor",
  handle: "ada",
  avatarUrl: "https://avatars.example/ada.png",
  matchesMember: false,
};

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

const realFetch = globalThis.fetch;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  authFetchMock.mockReset();
  signInMock.mockReset();
  fetchMock = vi.fn();
  globalThis.fetch = fetchMock as typeof fetch;
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

function renderBox(state: AccountLinkState) {
  const onLinked = vi.fn();
  const onUnlinked = vi.fn();
  const onNotYou = vi.fn();
  const view = render(() => (
    <PulseAccountLink
      apiUrl={API}
      member={ADA}
      state={state}
      onLinked={onLinked}
      onUnlinked={onUnlinked}
      onNotYou={onNotYou}
      class="mb-8"
    />
  ));
  return { view, onLinked, onUnlinked, onNotYou };
}

describe("PulseAccountLink", () => {
  it("draws at once from the state, with no request of its own", () => {
    renderBox({ signedIn: false, linkedGuestIds: [] });
    expect(screen.getByText("Link your musubi account")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(authFetchMock).not.toHaveBeenCalled();
  });

  it("signs in with prompt=select_account, so musubi always shows the account", async () => {
    renderBox({ signedIn: false, linkedGuestIds: [] });
    await fireEvent.click(screen.getByRole("button", { name: "Sign in with musubi" }));
    expect(signInMock).toHaveBeenCalledWith({ apiBase: API }, window.location.href, {
      prompt: "select_account",
    });
  });

  it("names the signed-in account before linking, says where mail will go, and sends that notice's version", async () => {
    authFetchMock.mockResolvedValueOnce(jsonResponse(201, { linked: true, guestId: "g-ada" }));
    const { onLinked } = renderBox({ signedIn: true, linkedGuestIds: [], account: ACCOUNT });
    expect(screen.getByText("Ada Okafor")).toBeTruthy();
    expect(screen.getByText("@ada")).toBeTruthy();
    expect(screen.getByText("Link Ada to @ada?")).toBeTruthy();
    const notice = screen.getByText(ACCOUNT_EMAIL_NOTICE.text);
    const button = screen.getByRole("button", { name: "Link" });
    expect(button.getAttribute("aria-describedby")).toBe(notice.id);
    expect(notice.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await fireEvent.click(button);
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith("g-ada"));
    const [url, init] = authFetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API}/api/account/link`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      emailNoticeVersion: ACCOUNT_EMAIL_NOTICE.version,
    });
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
  });

  it("asks for a reload when the page's notice is out of date, and links nothing", async () => {
    authFetchMock.mockResolvedValueOnce(jsonResponse(400, { error: "email_notice_outdated" }));
    const { onLinked } = renderBox({ signedIn: true, linkedGuestIds: [], account: ACCOUNT });
    await fireEvent.click(screen.getByRole("button", { name: "Link" }));
    await waitFor(() =>
      expect(screen.getByText("This page is out of date. Reload it and try again.")).toBeTruthy(),
    );
    expect(onLinked).not.toHaveBeenCalled();
  });

  it.each([
    ["a 400 for another reason", 400, "invalid_request"],
    ["a 500 that names the notice", 500, "email_notice_outdated"],
  ])("asks for no reload on %s", async (_name, status, error) => {
    authFetchMock.mockResolvedValueOnce(jsonResponse(status, { error }));
    renderBox({ signedIn: true, linkedGuestIds: [], account: ACCOUNT });
    await fireEvent.click(screen.getByRole("button", { name: "Link" }));
    await waitFor(() =>
      expect(screen.getByText("Couldn't link your account. Please try again.")).toBeTruthy(),
    );
    expect(screen.queryByText("This page is out of date. Reload it and try again.")).toBeNull();
  });

  it("falls back to the account's initial when the picture will not load", async () => {
    const avatarUrl = "https://avatars.example/ada-gone.png";
    const { view } = renderBox({
      signedIn: true,
      linkedGuestIds: [],
      account: { ...ACCOUNT, avatarUrl },
    });
    const img = view.container.querySelector("img");
    expect(img?.getAttribute("src")).toBe(avatarUrl);
    await fireEvent.error(img!);
    expect(view.container.querySelector("img")).toBeNull();
    expect(screen.getByText("A")).toBeTruthy();
  });

  it.each([
    ["an http: URL", "http://avatars.example/ada.png"],
    ["a javascript: URL", "javascript:alert(1)"],
    ["a relative URL", "/avatars/ada.png"],
    ["a malformed URL", "https://"],
  ])("draws the initial, not a picture, for %s", (_name, avatarUrl) => {
    const { view } = renderBox({
      signedIn: true,
      linkedGuestIds: [],
      account: { ...ACCOUNT, avatarUrl },
    });
    expect(view.container.querySelector("img")).toBeNull();
    expect(screen.getByText("A")).toBeTruthy();
  });

  it.each([
    ["the handle when there is no display name", { displayName: null, handle: "ada" }, "A"],
    ["a question mark when there is neither", { displayName: null, handle: null }, "?"],
  ])("takes the initial from %s", (_name, names, initial) => {
    const { view } = renderBox({
      signedIn: true,
      linkedGuestIds: [],
      account: { ...ACCOUNT, ...names, avatarUrl: null },
    });
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.querySelector("[aria-hidden='true']")?.textContent).toBe(initial);
  });

  it("draws the picture for an https: URL, with that src", () => {
    const { view } = renderBox({ signedIn: true, linkedGuestIds: [], account: ACCOUNT });
    expect(view.container.querySelector("img")?.getAttribute("src")).toBe(
      "https://avatars.example/ada.png",
    );
  });

  it("treats a 409 already_linked as linked", async () => {
    authFetchMock.mockResolvedValueOnce(jsonResponse(409, { error: "already_linked" }));
    const { onLinked } = renderBox({ signedIn: true, linkedGuestIds: [], account: ACCOUNT });
    await fireEvent.click(screen.getByRole("button", { name: "Link" }));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith("g-ada"));
  });

  it("sends the household back to 'Who are you?' on 409 member_required", async () => {
    authFetchMock.mockResolvedValueOnce(jsonResponse(409, { error: "member_required" }));
    const { onLinked, onNotYou } = renderBox({
      signedIn: true,
      linkedGuestIds: [],
      account: ACCOUNT,
    });
    await fireEvent.click(screen.getByRole("button", { name: "Link" }));
    await waitFor(() => expect(onNotYou).toHaveBeenCalled());
    expect(onLinked).not.toHaveBeenCalled();
  });

  it("offers sign-in again when the sign-in has expired", async () => {
    authFetchMock.mockRejectedValueOnce(new AuthExpiredError());
    renderBox({ signedIn: true, linkedGuestIds: [], account: ACCOUNT });
    await fireEvent.click(screen.getByRole("button", { name: "Link" }));
    await screen.findByRole("button", { name: "Sign in with musubi" });
    expect(screen.getByRole("alert").textContent).toContain("sign-in expired");
  });

  it("shows the account for a member linked to it, with Unlink", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { linked: false, guestId: "g-ada" }));
    const { onUnlinked } = renderBox({
      signedIn: true,
      linkedGuestIds: ["g-ada"],
      account: { ...ACCOUNT, matchesMember: true },
    });
    expect(screen.getByText("@ada")).toBeTruthy();
    expect(screen.getByText("✓ Linked")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
    await waitFor(() => expect(onUnlinked).toHaveBeenCalledWith("g-ada"));
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${API}/api/account/link/g-ada`);
  });

  it("names neither account when the member is linked to a different one", () => {
    const { view } = renderBox({ signedIn: true, linkedGuestIds: ["g-ada"] });
    expect(screen.getByText("Ada is linked to a different musubi account.")).toBeTruthy();
    expect(view.container.querySelector("img")).toBeNull();
    expect(screen.queryByText(/@/)).toBeNull();
  });

  it("says the member is linked when signed out, and offers sign-in to manage it", async () => {
    renderBox({ signedIn: false, linkedGuestIds: ["g-ada"] });
    expect(screen.getByText("Ada · linked to musubi")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unlink" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Sign in to manage" }));
    expect(signInMock).toHaveBeenCalledWith({ apiBase: API }, window.location.href, {
      prompt: "select_account",
    });
  });

  it("hands 'Not you?' to the panel", async () => {
    const { onNotYou } = renderBox({ signedIn: true, linkedGuestIds: [], account: ACCOUNT });
    await fireEvent.click(screen.getByRole("button", { name: "Not you?" }));
    expect(onNotYou).toHaveBeenCalled();
  });
});
