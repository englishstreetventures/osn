import { ACCOUNT_EMAIL_NOTICE } from "@cire/guest-email";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AccountLinkState,
  FamilyMember,
  MailDelivery,
  SignedInAccount,
} from "../../src/components/types";
import { description } from "../test-support/described";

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
const BOB: FamilyMember = { ...ADA, guestId: "g-bob", firstName: "Bob" };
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
const realAddress = window.location.href;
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
  window.history.replaceState(null, "", realAddress);
});

function renderBox(
  initial: AccountLinkState,
  options: {
    delivery?: MailDelivery | null;
    chooses?: (guestId: string) => AccountLinkState | null;
  } = {},
) {
  const [member, setMember] = createSignal(ADA);
  const [state, setState] = createSignal(initial);
  const [delivery, setDelivery] = createSignal<MailDelivery | null>(options.delivery ?? null);
  const onLinked = vi.fn((guestId: string) => {
    setState((s) => ({ ...s, linkedGuestIds: [...s.linkedGuestIds, guestId] }));
    setDelivery("account");
  });
  const onUnlinked = vi.fn((guestId: string, next: MailDelivery | null) => {
    setState((s) => ({ ...s, linkedGuestIds: s.linkedGuestIds.filter((id) => id !== guestId) }));
    setDelivery(next);
  });
  const onChoose = vi.fn(async (guestId: string) => {
    const answer = options.chooses ? options.chooses(guestId) : state();
    if (answer === null) return "failed" as const;
    setMember(guestId === BOB.guestId ? BOB : ADA);
    setState(answer);
    return answer.linkedGuestIds.includes(guestId) ? ("linked" as const) : ("unlinked" as const);
  });
  const onNotYou = vi.fn();
  const view = render(() => (
    <PulseAccountLink
      apiUrl={API}
      member={member()}
      state={state()}
      delivery={delivery()}
      onLinked={onLinked}
      onUnlinked={onUnlinked}
      onChoose={onChoose}
      onNotYou={onNotYou}
      class="mb-8"
    />
  ));
  return { view, onLinked, onUnlinked, onChoose, onNotYou };
}

const unlinked: AccountLinkState = { signedIn: true, linkedGuestIds: [], account: ACCOUNT };
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const heading = () => screen.getByRole("heading", { name: "Link your musubi account" });
const sentBody = (call: number): unknown =>
  JSON.parse((authFetchMock.mock.calls[call]![1] as RequestInit).body as string);
const otherGuest = (guest: Partial<FamilyMember> = {}) =>
  jsonResponse(422, {
    error: "other_guest_matches",
    guest: { guestId: "g-bob", firstName: "Bob", lastName: "Okafor", nickname: null, ...guest },
  });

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
      expect(
        screen.getByText("This page is out of date. Please reload it and try again."),
      ).toBeTruthy(),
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
      expect(screen.getByText("Couldn’t link your account. Please try again.")).toBeTruthy(),
    );
    expect(
      screen.queryByText("This page is out of date. Please reload it and try again."),
    ).toBeNull();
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

  describe("on 409 already_linked, which does not say who is linked to whom", () => {
    it("asks the API and shows the member's link when it was theirs", async () => {
      authFetchMock.mockResolvedValueOnce(jsonResponse(409, { error: "already_linked" }));
      const { onChoose, onLinked } = renderBox(unlinked, {
        chooses: () => ({ signedIn: true, linkedGuestIds: ["g-ada"] }),
      });
      await press("Link");
      await screen.findByText("Ada is linked to a different musubi account.");
      expect(onChoose).toHaveBeenCalledExactlyOnceWith("g-ada");
      expect(onLinked).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("status").textContent).toBe("Ada is already linked to musubi.");
      await waitFor(() => expect(document.activeElement).toBe(heading()));
    });

    it("says the account is someone else's when the member is still unlinked", async () => {
      authFetchMock.mockResolvedValueOnce(jsonResponse(409, { error: "already_linked" }));
      const { onLinked } = renderBox(unlinked, {
        chooses: () => ({ ...unlinked, linkedGuestIds: ["g-bob"] }),
      });
      await press("Link");
      expect((await screen.findByRole("alert")).textContent).toContain(
        "This musubi account is already linked to someone else on your invitation.",
      );
      expect(onLinked).not.toHaveBeenCalled();
      expect(screen.queryByText("✓ Linked")).toBeNull();
    });

    it("asks for another try when the API cannot be asked", async () => {
      authFetchMock.mockResolvedValueOnce(jsonResponse(409, { error: "already_linked" }));
      renderBox(unlinked, { chooses: () => null });
      await press("Link");
      expect((await screen.findByRole("alert")).textContent).toContain(
        "Couldn’t link your account. Please try again.",
      );
    });
  });

  it("sends the household back to 'Who are you?' on 409 member_required", async () => {
    authFetchMock.mockResolvedValueOnce(jsonResponse(409, { error: "member_required" }));
    const { onLinked, onNotYou } = renderBox({
      signedIn: true,
      linkedGuestIds: [],
      account: ACCOUNT,
    });
    await fireEvent.click(screen.getByRole("button", { name: "Link" }));
    await waitFor(() => expect(onNotYou).toHaveBeenCalledExactlyOnceWith(false));
    expect(onLinked).not.toHaveBeenCalled();
  });

  it("offers sign-in again when the sign-in has expired", async () => {
    authFetchMock.mockRejectedValueOnce(new AuthExpiredError());
    renderBox({ signedIn: true, linkedGuestIds: [], account: ACCOUNT });
    await fireEvent.click(screen.getByRole("button", { name: "Link" }));
    await screen.findByRole("button", { name: "Sign in with musubi" });
    expect(screen.getByRole("alert").textContent).toContain("sign-in expired");
    await waitFor(() => expect(document.activeElement).toBe(heading()));
  });

  it("shows the account for a member linked to it, with Unlink", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { linked: false, guestId: "g-ada", delivery: "stopped" }),
    );
    const { onUnlinked } = renderBox({
      signedIn: true,
      linkedGuestIds: ["g-ada"],
      account: { ...ACCOUNT, matchesMember: true },
    });
    expect(screen.getByText("@ada")).toBeTruthy();
    expect(screen.getByText("✓ Linked")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
    await waitFor(() => expect(onUnlinked).toHaveBeenCalledWith("g-ada", "stopped"));
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${API}/api/account/link/g-ada`);
    await screen.findByText("Link Ada to @ada?");
    expect(screen.getByRole("status").textContent).toBe("Ada is no longer linked to musubi.");
    await waitFor(() => expect(document.activeElement).toBe(heading()));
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

  it("links to the privacy notice beside where the mail will go", () => {
    renderBox(unlinked);
    const link = screen.getByRole("link", {
      name: /^privacy notice ?\(opens in a new tab\)$/,
    });
    expect(link.getAttribute("href")).toBe("/privacy/");
    expect(description(screen.getByRole("button", { name: "Link" }))).toContain(
      ACCOUNT_EMAIL_NOTICE.text,
    );
  });

  it("says it is linked, moves focus to the heading, and keeps saying where mail goes", async () => {
    authFetchMock.mockResolvedValueOnce(jsonResponse(201, { linked: true, guestId: "g-ada" }));
    renderBox(unlinked);
    expect(screen.getByRole("status").textContent).toBe("");
    await press("Link");
    await screen.findByText("✓ Linked");
    expect(screen.getByRole("status").textContent).toBe("Ada is linked to @ada.");
    expect(
      screen.getByText("Any wedding emails go to the linked account’s email address."),
    ).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(heading()));
  });

  it("shows the guest the API linked when another tab had chosen them", async () => {
    authFetchMock.mockResolvedValueOnce(jsonResponse(201, { linked: true, guestId: "g-bob" }));
    const { onChoose, onLinked } = renderBox(unlinked, {
      chooses: () => ({ ...unlinked, linkedGuestIds: ["g-bob"] }),
    });
    await press("Link");
    await screen.findByText("✓ Linked");
    expect(onChoose).toHaveBeenCalledExactlyOnceWith("g-bob");
    expect(onLinked).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe(
      "This account is linked to your invitation.",
    );
    await waitFor(() => expect(document.activeElement).toBe(heading()));
  });

  it("asks for another try when that guest cannot be shown", async () => {
    authFetchMock.mockResolvedValueOnce(jsonResponse(201, { linked: true, guestId: "g-bob" }));
    renderBox(unlinked, { chooses: () => null });
    await press("Link");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Couldn’t link your account. Please try again.",
    );
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("says that linking is not available when the API says so", async () => {
    authFetchMock.mockResolvedValueOnce(jsonResponse(503, { error: "unavailable" }));
    renderBox(unlinked);
    await press("Link");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Account linking isn’t available right now.",
    );
  });

  it("names the unlinking while it runs, and takes back what it said of the last press", async () => {
    authFetchMock.mockResolvedValueOnce(jsonResponse(201, { linked: true, guestId: "g-ada" }));
    renderBox(unlinked);
    await press("Link");
    await screen.findByText("✓ Linked");
    expect(screen.getByRole("status").textContent).toBe("Ada is linked to @ada.");
    let answer: (res: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    await press("Unlink");
    await screen.findByRole("button", { name: "Unlinking…" });
    expect(screen.getByRole("status").textContent).toBe("");
    answer(jsonResponse(500, {}));
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Unlink" })).toBeTruthy();
  });

  it("says nothing of mail for a link that is not mailed", () => {
    renderBox({ ...unlinked, linkedGuestIds: ["g-ada"] });
    expect(screen.getByText("✓ Linked")).toBeTruthy();
    expect(screen.queryByText(/wedding emails/)).toBeNull();
  });

  it("holds one press at a time, and keeps focus on the one pressed", async () => {
    let answer: (res: Response) => void = () => {};
    authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    const { onNotYou } = renderBox(unlinked);
    const button = screen.getByRole("button", { name: "Link" });
    button.focus();
    await fireEvent.click(button);
    await waitFor(() => expect(button.textContent).toBe("Linking…"));
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(button);
    await fireEvent.click(button);
    await press("Not you?");
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    expect(onNotYou).not.toHaveBeenCalled();
    answer(jsonResponse(500, {}));
    await screen.findByRole("alert");
    expect(button.textContent).toBe("Link");
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it.each([
    [
      "a refusal of another account's unlink",
      403,
      "Only the musubi account this seat is linked to",
    ],
    ["a failed unlink", 500, "Couldn’t unlink. Please try again."],
  ])("keeps the link on %s", async (_, status, message) => {
    fetchMock.mockResolvedValueOnce(jsonResponse(status, {}));
    const { onUnlinked } = renderBox({ ...unlinked, linkedGuestIds: ["g-ada"] });
    await press("Unlink");
    expect((await screen.findByRole("alert")).textContent).toContain(message);
    expect(onUnlinked).not.toHaveBeenCalled();
    expect(screen.getByText("✓ Linked")).toBeTruthy();
  });

  describe("when the account's name is another guest's", () => {
    const question = "This account’s name matches Bob on your invitation, not Ada. Are you Bob?";

    async function asked(
      options: Parameters<typeof renderBox>[1] = {},
      guest: Partial<FamilyMember> = {},
    ) {
      authFetchMock.mockResolvedValueOnce(otherGuest(guest));
      const box = renderBox(unlinked, options);
      await press("Link");
      await screen.findByText(/Are you /);
      return box;
    }

    it("suggests that guest, links nobody, and keeps the mail notice on both answers", async () => {
      const { onLinked, onChoose } = await asked();
      const asks = screen.getByText(question);
      await waitFor(() => expect(document.activeElement).toBe(asks));
      for (const name of ["Yes, I’m Bob", "No, I’m Ada"]) {
        expect(description(screen.getByRole("button", { name }))).toContain(
          ACCOUNT_EMAIL_NOTICE.text,
        );
      }
      expect(screen.queryByRole("button", { name: "Link" })).toBeNull();
      expect(onChoose).not.toHaveBeenCalled();
      expect(onLinked).not.toHaveBeenCalled();
      expect(authFetchMock).toHaveBeenCalledTimes(1);
    });

    it("switches to that guest on a yes, then links them", async () => {
      const { onLinked, onChoose } = await asked();
      authFetchMock.mockResolvedValueOnce(jsonResponse(201, { linked: true, guestId: "g-bob" }));
      await press("Yes, I’m Bob");
      await waitFor(() => expect(onLinked).toHaveBeenCalledWith("g-bob"));
      expect(onChoose).toHaveBeenCalledExactlyOnceWith("g-bob");
      expect(sentBody(1)).toEqual({ emailNoticeVersion: ACCOUNT_EMAIL_NOTICE.version });
      expect(screen.getByRole("status").textContent).toBe("Bob is linked to @ada.");
      await waitFor(() => expect(document.activeElement).toBe(heading()));
    });

    it("links nobody again when that guest turns out to be linked already", async () => {
      const { onLinked } = await asked({
        chooses: () => ({ ...unlinked, linkedGuestIds: ["g-bob"] }),
      });
      await press("Yes, I’m Bob");
      await screen.findByText("✓ Linked");
      expect(authFetchMock).toHaveBeenCalledTimes(1);
      expect(onLinked).not.toHaveBeenCalled();
      expect(screen.getByRole("status").textContent).toBe("Bob is already linked to musubi.");
      await waitFor(() => expect(document.activeElement).toBe(heading()));
    });

    it("links the guest they picked on a no, confirmed by that guest's id", async () => {
      const { onLinked, onChoose } = await asked();
      authFetchMock.mockResolvedValueOnce(jsonResponse(201, { linked: true, guestId: "g-ada" }));
      await press("No, I’m Ada");
      await waitFor(() => expect(onLinked).toHaveBeenCalledWith("g-ada"));
      expect(onChoose).not.toHaveBeenCalled();
      expect(sentBody(1)).toEqual({
        emailNoticeVersion: ACCOUNT_EMAIL_NOTICE.version,
        confirmedGuestId: "g-ada",
      });
    });

    it("keeps asking, and links nobody, when the switch is not saved", async () => {
      await asked({ chooses: () => null });
      const yes = screen.getByRole("button", { name: "Yes, I’m Bob" });
      yes.focus();
      await fireEvent.click(yes);
      expect((await screen.findByRole("alert")).textContent).toContain(
        "Couldn’t switch to Bob. Please try again.",
      );
      expect(screen.getByText(question)).toBeTruthy();
      expect(authFetchMock).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(yes);
    });

    it("names the question as it was asked while the switch and the link run", async () => {
      await asked();
      let answer: (res: Response) => void = () => {};
      authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
      await press("Yes, I’m Bob");
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
      expect(screen.getByText(question)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Linking…" })).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "No, I’m Ada" }).getAttribute("aria-disabled"),
      ).toBe("true");
      answer(jsonResponse(500, {}));
      await screen.findByText("Link Bob to @ada?");
      expect(screen.getByRole("alert").textContent).toContain("Couldn’t link your account.");
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByText("Link Bob to @ada?")),
      );
    });

    it("keeps the question when saying no fails", async () => {
      await asked();
      let answer: (res: Response) => void = () => {};
      authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
      await press("No, I’m Ada");
      await screen.findByRole("button", { name: "Linking…" });
      expect(screen.getByRole("button", { name: "Yes, I’m Bob" })).toBeTruthy();
      answer(jsonResponse(502, {}));
      expect((await screen.findByRole("alert")).textContent).toContain(
        "Couldn’t link your account.",
      );
      expect(screen.getByText(question)).toBeTruthy();
    });

    it("tells two guests of one first name apart", async () => {
      await asked({}, { firstName: "Ada", lastName: "Mensah", nickname: "Junior" });
      expect(
        screen.getByText(
          "This account’s name matches Ada Mensah on your invitation, not Ada Okafor. Are you Ada Mensah?",
        ),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: "Yes, I’m Ada Mensah" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "No, I’m Ada Okafor" })).toBeTruthy();
    });

    it("tells them apart when one has no last name", async () => {
      await asked({}, { firstName: "Ada", lastName: "" });
      expect(screen.getByRole("button", { name: "Yes, I’m Ada" }).textContent).toBe("Yes, I’m Ada");
      expect(screen.getByRole("button", { name: "No, I’m Ada Okafor" })).toBeTruthy();
    });

    it("adds a nickname where the full names are the same", async () => {
      await asked({}, { firstName: "Ada", nickname: "Junior" });
      expect(screen.getByRole("button", { name: "Yes, I’m Ada Okafor (Junior)" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "No, I’m Ada Okafor" })).toBeTruthy();
    });

    it.each([
      ["no guest", undefined],
      ["a guest with no id", { firstName: "Bob" }],
      ["a guest with no name", { guestId: "g-bob", firstName: 7 }],
    ])("asks whether they are the guest they picked when it names %s", async (_, guest) => {
      authFetchMock.mockResolvedValueOnce(
        jsonResponse(422, { error: "other_guest_matches", guest }),
      );
      renderBox(unlinked);
      await press("Link");
      expect(await screen.findByText(/Are you Ada\?/)).toBeTruthy();
    });
  });

  describe("when the account's name is nobody's", () => {
    const question = "This account’s name doesn’t match Ada’s on the invitation. Are you Ada?";

    async function asked() {
      authFetchMock.mockResolvedValueOnce(jsonResponse(422, { error: "confirmation_required" }));
      const box = renderBox(unlinked);
      await press("Link");
      await screen.findByText(question);
      return box;
    }

    it("asks, with the mail notice on the yes, and links only after it", async () => {
      const { onLinked } = await asked();
      await waitFor(() => expect(document.activeElement).toBe(screen.getByText(question)));
      const yes = screen.getByRole("button", { name: "Yes, I’m Ada" });
      expect(description(yes)).toContain(ACCOUNT_EMAIL_NOTICE.text);
      expect(onLinked).not.toHaveBeenCalled();
      authFetchMock.mockResolvedValueOnce(jsonResponse(201, { linked: true, guestId: "g-ada" }));
      await fireEvent.click(yes);
      await waitFor(() => expect(onLinked).toHaveBeenCalledWith("g-ada"));
      expect(sentBody(1)).toEqual({
        emailNoticeVersion: ACCOUNT_EMAIL_NOTICE.version,
        confirmedGuestId: "g-ada",
      });
      fetchMock.mockResolvedValueOnce(jsonResponse(200, { linked: false, guestId: "g-ada" }));
      await press("Unlink");
      expect(await screen.findByText("Link Ada to @ada?")).toBeTruthy();
    });

    it("asks who they are again on a no, and links nobody", async () => {
      const { onLinked, onNotYou } = await asked();
      await press("No, I’m not Ada");
      expect(onNotYou).toHaveBeenCalledOnce();
      expect(authFetchMock).toHaveBeenCalledTimes(1);
      expect(onLinked).not.toHaveBeenCalled();
    });

    it("asks again, with focus kept, when the yes fails", async () => {
      await asked();
      authFetchMock.mockRejectedValueOnce(new TypeError("offline"));
      const yes = screen.getByRole("button", { name: "Yes, I’m Ada" });
      yes.focus();
      await fireEvent.click(yes);
      expect((await screen.findByRole("alert")).textContent).toContain(
        "Couldn’t link your account.",
      );
      expect(screen.getByText(question)).toBeTruthy();
      expect(document.activeElement).toBe(yes);
    });
  });

  describe("back from a sign-in that did not happen", () => {
    const signedOut: AccountLinkState = { signedIn: false, linkedGuestIds: [] };
    const DECLINED = "Sign-in was cancelled.";
    const FAILED = "Sign-in did not go through. Please try again.";
    const UNAVAILABLE = "Signing in isn’t available right now. Please try again later.";
    const address = () =>
      `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const arrive = (reason: string) =>
      window.history.replaceState(
        null,
        "",
        `/smith?from=text&auth_error=${encodeURIComponent(reason)}#rsvp`,
      );

    it.each([
      ["a cancelled sign-in", "sign_in_declined", DECLINED],
      ["a failed sign-in", "sign_in_failed", FAILED],
      ["sign-in being unavailable", "sign_in_unavailable", UNAVAILABLE],
      ["an unknown reason", "Your account is locked. Call 555 0100.", FAILED],
      ["a reason named like a property every object inherits", "constructor", FAILED],
      ["an empty reason", "", FAILED],
    ])("says so for %s, and takes only the reason out of the address", async (_, reason, line) => {
      arrive(reason);
      renderBox(signedOut);
      expect((await screen.findByRole("alert")).textContent).toBe(`Error: ${line}`);
      expect(address()).toBe("/smith?from=text#rsvp");
    });

    it.each([
      ["a signed-in guest", unlinked],
      ["a linked guest who is signed in", { ...unlinked, linkedGuestIds: ["g-ada"] }],
    ])("shows no failure line to %s, and still takes the reason out", async (_, state) => {
      arrive("sign_in_failed");
      renderBox(state);
      await waitFor(() => expect(address()).toBe("/smith?from=text#rsvp"));
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it.each([
      ["a guest with no link", signedOut, "Sign in with musubi"],
      ["a linked guest", { signedIn: false, linkedGuestIds: ["g-ada"] }, "Sign in to manage"],
    ])(
      "tells %s who is signed out, and drops the line on the next press",
      async (_, state, button) => {
        arrive("sign_in_declined");
        renderBox(state);
        expect((await screen.findByRole("alert")).textContent).toBe(`Error: ${DECLINED}`);
        expect(address()).toBe("/smith?from=text#rsvp");
        await press(button);
        await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
        expect(signInMock).toHaveBeenCalledExactlyOnceWith(
          { apiBase: API },
          new URL("/smith?from=text#rsvp", window.location.origin).toString(),
          { prompt: "select_account" },
        );
      },
    );
  });
});
