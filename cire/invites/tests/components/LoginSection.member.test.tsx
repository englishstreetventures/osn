import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, expect, it, vi } from "vitest";

import type { ClaimResult, FamilyMember } from "../../src/components/types";

const signOutMock = vi.fn(() => Promise.resolve(true));
vi.mock("@shared/rp-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/rp-auth")>()),
  signOut: (...args: unknown[]) => signOutMock(...(args as [])),
}));

vi.mock("../../src/components/PulseAccountLink", () => ({
  PulseAccountLink: (props: { member: FamilyMember }) => (
    <div data-testid="pulse-account-link-stub" data-member={props.member.guestId} />
  ),
}));

import { LoginSection } from "../../src/components/LoginSection";

const member = (firstName: string, extra: Partial<FamilyMember> = {}): FamilyMember => ({
  guestId: `g-${firstName}`,
  firstName,
  lastName: "Okafor",
  nickname: null,
  eventIds: [],
  ...extra,
});

const household = (members: FamilyMember[], chosen: string | null): ClaimResult => ({
  publicId: "OKAFOR-LILY-AB12CD",
  familyName: "Okafor",
  members,
  events: [],
  rsvps: [],
  accountLink: { enabled: true, signedIn: true, linkedGuestIds: [] },
  member: chosen === null ? null : { guestId: chosen },
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  signOutMock.mockClear();
});

function renderPanel(initial: ClaimResult) {
  const [result, setResult] = createSignal<ClaimResult>(initial);
  const view = render(() => (
    <LoginSection
      apiUrl="https://api.test"
      result={result()}
      onClaimed={() => {}}
      onMemberChange={(update) => setResult(update(result()))}
    />
  ));
  return { view, result };
}

it("asks a household of several who is answering, listing no plus-one", () => {
  vi.stubGlobal("fetch", vi.fn());
  const { view } = renderPanel(
    household([member("Chidi"), member("Ada"), member("Sam", { plusOneOf: "g-Chidi" })], null),
  );
  expect(view.getByText("Who are you?")).toBeTruthy();
  expect(view.getByRole("button", { name: "Chidi" })).toBeTruthy();
  expect(view.getByRole("button", { name: "Ada" })).toBeTruthy();
  expect(view.queryByRole("button", { name: "Sam" })).toBeNull();
  expect(view.queryByTestId("pulse-account-link-stub")).toBeNull();
});

it("asks nothing of a household with the step off", () => {
  vi.stubGlobal("fetch", vi.fn());
  const { member: _, ...off } = household([member("Chidi"), member("Ada")], null);
  const { view } = renderPanel(off);
  expect(view.queryByText("Who are you?")).toBeNull();
});

it("records the choice and takes the API's link state for that member", async () => {
  const fetchMock = vi.fn(() =>
    Promise.resolve(
      Response.json({
        member: { guestId: "g-Ada" },
        accountLink: { enabled: true, signedIn: true, linkedGuestIds: ["g-Ada"] },
      }),
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  const { view, result } = renderPanel(household([member("Chidi"), member("Ada")], null));

  fireEvent.click(view.getByRole("button", { name: "Ada" }));
  await view.findByText(/Answering as Ada/);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://api.test/api/claim/member");
  expect(init.method).toBe("POST");
  expect(init.body).toBe(JSON.stringify({ guestId: "g-Ada" }));
  expect(result().member).toEqual({ guestId: "g-Ada" });
  expect(result().accountLink).toEqual({
    enabled: true,
    signedIn: true,
    linkedGuestIds: ["g-Ada"],
  });
  expect((await view.findByTestId("pulse-account-link-stub")).dataset.member).toBe("g-Ada");
});

it("keeps the chosen member's own address from the API's answer", async () => {
  const email = { address: "ada@example.test", source: "organiser_attested" };
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(Response.json({ member: { guestId: "g-Ada", email }, accountLink: null })),
    ),
  );
  const { view, result } = renderPanel(household([member("Chidi"), member("Ada")], null));

  fireEvent.click(view.getByRole("button", { name: "Ada" }));
  await view.findByText(/Answering as Ada/);
  expect(result().member).toEqual({ guestId: "g-Ada", email });
});

it("says so when the choice is not saved, and asks again", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(null, { status: 500 }))),
  );
  const { view, result } = renderPanel(household([member("Chidi"), member("Ada")], null));

  fireEvent.click(view.getByRole("button", { name: "Ada" }));
  expect((await view.findByRole("alert")).textContent).toBe(
    "Error: Couldn't save that. Please try again.",
  );
  expect(view.getByText("Who are you?")).toBeTruthy();
  expect(view.getByRole("button", { name: "Ada" })).toBeTruthy();
  expect(result().member).toBeNull();
});

it("'Not you?' clears the member and ends the musubi sign-in", async () => {
  const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
  vi.stubGlobal("fetch", fetchMock);
  const { view, result } = renderPanel(household([member("Chidi"), member("Ada")], "g-Chidi"));

  fireEvent.click(view.getByRole("button", { name: "Not you?" }));
  expect(await view.findByText("Who are you?")).toBeTruthy();
  expect(result().member).toBeNull();
  expect(result().accountLink).toEqual({ enabled: true, signedIn: false, linkedGuestIds: [] });
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://api.test/api/claim/member");
  expect(init.method).toBe("DELETE");
  await waitFor(() => expect(signOutMock).toHaveBeenCalledWith({ apiBase: "https://api.test" }));
});

it("'Not you?' keeps the member and asks again when the server did not clear it", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(null, { status: 503 }))),
  );
  const { view, result } = renderPanel(household([member("Chidi"), member("Ada")], "g-Chidi"));

  fireEvent.click(view.getByRole("button", { name: "Not you?" }));
  expect((await view.findByRole("alert")).textContent).toBe(
    "Error: Couldn't sign you out. Please try again.",
  );
  expect(view.getByText(/Answering as Chidi/)).toBeTruthy();
  expect(view.queryByText("Who are you?")).toBeNull();
  expect(result().member).toEqual({ guestId: "g-Chidi" });
  expect(result().accountLink).toEqual({ enabled: true, signedIn: true, linkedGuestIds: [] });
});

it("'Not you?' keeps the member when the musubi sign-out fails", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(null, { status: 204 }))),
  );
  signOutMock.mockResolvedValueOnce(false);
  const { view, result } = renderPanel(household([member("Chidi"), member("Ada")], "g-Chidi"));

  fireEvent.click(view.getByRole("button", { name: "Not you?" }));
  expect(await view.findByRole("alert")).toBeTruthy();
  expect(result().member).toEqual({ guestId: "g-Chidi" });
});

it("'Not you?' sends one request while one is in flight, and a retry clears the error", async () => {
  let release: (res: Response) => void = () => {};
  const fetchMock = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const { view } = renderPanel(household([member("Chidi"), member("Ada")], "g-Chidi"));
  const button = view.getByRole("button", { name: "Not you?" }) as HTMLButtonElement;

  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(button.disabled).toBe(true));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  release(new Response(null, { status: 503 }));
  expect(await view.findByRole("alert")).toBeTruthy();
  expect(button.disabled).toBe(false);

  fetchMock.mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
  fireEvent.click(button);
  expect(await view.findByText("Who are you?")).toBeTruthy();
  expect(view.queryByRole("alert")).toBeNull();
});

function renderClosed(initial: ClaimResult) {
  const [result, setResult] = createSignal<ClaimResult>(initial);
  const view = render(() => (
    <LoginSection
      apiUrl="https://api.test"
      result={result()}
      rsvpDeadlineState="closed"
      onClaimed={() => {}}
      onMemberChange={(update) => setResult(update(result()))}
    />
  ));
  return { view, result };
}

it("shows no email box to a member with no address once RSVPs have closed", () => {
  const { view } = renderClosed(household([member("Chidi"), member("Ada")], "g-Ada"));
  expect(view.queryByRole("region", { name: "Wedding emails" })).toBeNull();
});

it("keeps the email box, with removal only, for a member whose address is on file after close", async () => {
  const email = { address: "ada@example.test", source: "guest" } as const;
  const initial = household([member("Chidi"), member("Ada")], "g-Ada");
  const { view } = renderClosed({ ...initial, member: { guestId: "g-Ada", email } });
  const box = await view.findByRole("region", { name: "Wedding emails" });
  expect(box.textContent).toContain("ada@example.test");
  expect(view.queryByRole("button", { name: "Change email" })).toBeNull();
});

it("keeps the email box when the deadline passes while it is open", async () => {
  const [state, setState] = createSignal<"open" | "closed">("open");
  const [result, setResult] = createSignal<ClaimResult>(
    household([member("Chidi"), member("Ada")], "g-Ada"),
  );
  const view = render(() => (
    <LoginSection
      apiUrl="https://api.test"
      result={result()}
      rsvpDeadlineState={state()}
      onClaimed={() => {}}
      onMemberChange={(update) => setResult(update(result()))}
    />
  ));
  const field = await view.findByLabelText("Your email, Ada");
  field.focus();
  setState("closed");
  await waitFor(() => expect(view.queryByLabelText("Your email, Ada")).toBeNull());
  const box = view.getByRole("region", { name: "Wedding emails" });
  expect(box.querySelector("output")?.textContent).toMatch(/RSVPs have closed/);
  expect(document.activeElement).toBe(view.getByRole("heading", { name: "Wedding emails" }));
});

it("keeps the email box mounted, with its removal note, after the member removes the address once closed", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(Response.json({ email: null }))),
  );
  const email = { address: "ada@example.test", source: "guest" } as const;
  const initial = household([member("Chidi"), member("Ada")], "g-Ada");
  const { view, result } = renderClosed({ ...initial, member: { guestId: "g-Ada", email } });
  fireEvent.click(await view.findByRole("button", { name: "Remove email" }));
  await waitFor(() => expect(result().member).toEqual({ guestId: "g-Ada" }));
  const box = view.getByRole("region", { name: "Wedding emails" });
  expect(box.querySelector("output")?.textContent).toMatch(/Removed/);
  await waitFor(() =>
    expect(document.activeElement).toBe(view.getByRole("heading", { name: "Wedding emails" })),
  );
});
