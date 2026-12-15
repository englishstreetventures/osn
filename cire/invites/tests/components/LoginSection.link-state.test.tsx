import { cleanup, fireEvent, render, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, expect, it, vi } from "vitest";

import { LoginSection } from "../../src/components/LoginSection";
import type { ClaimResult } from "../../src/components/types";

const accountLink = {
  enabled: true,
  signedIn: true,
  linkedGuestIds: [] as string[],
  account: { displayName: "Chidi O", handle: "chidi", avatarUrl: null, matchesMember: false },
};
const household: ClaimResult = {
  publicId: "OKAFOR-LILY-AB12CD",
  familyName: "Okafor",
  members: [
    { guestId: "g-chidi", firstName: "Chidi", lastName: "Okafor", nickname: null, eventIds: [] },
    { guestId: "g-ada", firstName: "Ada", lastName: "Okafor", nickname: null, eventIds: [] },
  ],
  events: [],
  rsvps: [],
  accountLink,
  member: { guestId: "g-chidi" },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("draws the account link from the claim payload, with no request to wait on", async () => {
  const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", fetchMock);

  const view = render(() => (
    <LoginSection
      apiUrl="https://api.test"
      result={household}
      onClaimed={() => {}}
      onMemberChange={() => {}}
    />
  ));

  await view.findByText("Link your musubi account", {}, { timeout: 3000 });
  expect(view.getByText("Link Chidi to @chidi?")).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("draws the sign-in control when the payload says signed out", async () => {
  const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", fetchMock);

  const view = render(() => (
    <LoginSection
      apiUrl="https://api.test"
      result={{ ...household, accountLink: { enabled: true, signedIn: false, linkedGuestIds: [] } }}
      onClaimed={() => {}}
      onMemberChange={() => {}}
    />
  ));

  await view.findByRole("button", { name: "Sign in with musubi" }, { timeout: 3000 });
  expect(view.queryByText(/Link Chidi to/)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("hands a new link to the page, which keeps it through a later copy of the payload", async () => {
  const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(
      init?.method === "POST"
        ? Response.json({ linked: true, guestId: "g-chidi" }, { status: 201 })
        : new Promise<Response>(() => {}),
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  const [result, setResult] = createSignal<ClaimResult>(household);

  const view = render(() => (
    <LoginSection
      apiUrl="https://api.test"
      result={result()}
      onClaimed={() => {}}
      onMemberChange={(update) => setResult(update(result()))}
    />
  ));
  fireEvent.click(await view.findByRole("button", { name: "Link" }, { timeout: 3000 }));
  await waitFor(() => expect(view.getByText("✓ Linked")).toBeTruthy());

  setResult({ ...result(), rsvps: [] });
  expect(view.getByText("✓ Linked")).toBeTruthy();
});

it("switches the household to the guest it suggests, then links them", async () => {
  const requests: [string, unknown][] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(typeof input === "string" ? input : input.toString()).pathname;
      requests.push([path, init?.body ? JSON.parse(init.body as string) : undefined]);
      if (path === "/api/claim/member") {
        return Response.json({
          member: { guestId: "g-ada" },
          accountLink,
        });
      }
      return requests.filter(([p]) => p === "/api/account/link").length === 1
        ? Response.json(
            {
              error: "other_guest_matches",
              guest: { guestId: "g-ada", firstName: "Ada", lastName: "Okafor", nickname: null },
            },
            { status: 422 },
          )
        : Response.json({ linked: true, guestId: "g-ada" }, { status: 201 });
    }),
  );
  const [result, setResult] = createSignal<ClaimResult>(household);
  const view = render(() => (
    <LoginSection
      apiUrl="https://api.test"
      result={result()}
      onClaimed={() => {}}
      onMemberChange={(update) => setResult(update(result()))}
    />
  ));
  fireEvent.click(await view.findByRole("button", { name: "Link" }, { timeout: 3000 }));
  fireEvent.click(await view.findByRole("button", { name: "Yes, I’m Ada" }));

  await waitFor(() => expect(view.getByText("✓ Linked")).toBeTruthy());
  expect(requests.map(([path]) => path)).toEqual([
    "/api/account/link",
    "/api/claim/member",
    "/api/account/link",
  ]);
  expect(requests[1]?.[1]).toEqual({ guestId: "g-ada" });
  expect(requests[2]?.[1]).not.toHaveProperty("confirmedGuestId");
  expect(view.getByText(/^Answering as Ada/)).toBeTruthy();
  expect(result().member).toEqual({ guestId: "g-ada", delivery: "account" });
  expect(result().accountLink).toMatchObject({ linkedGuestIds: ["g-ada"] });
  expect(await view.findByText(/any wedding emails go to its email address/)).toBeTruthy();
});

it("shows the link another page made, and where emails go once it is taken off", async () => {
  const own = { address: "chidi@example.test", source: "guest" };
  const answers: Record<string, () => Response> = {
    "POST /api/account/link": () => Response.json({ error: "already_linked" }, { status: 409 }),
    "POST /api/claim/member": () =>
      Response.json({
        member: { guestId: "g-chidi", email: own, delivery: "account" },
        accountLink: { ...accountLink, linkedGuestIds: ["g-chidi"] },
      }),
    "DELETE /api/account/link/g-chidi": () =>
      Response.json({ linked: false, guestId: "g-chidi", delivery: "stopped" }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const { pathname } = new URL(typeof input === "string" ? input : input.toString());
      return answers[`${init?.method} ${pathname}`]!();
    }),
  );
  const [result, setResult] = createSignal<ClaimResult>(household);
  const view = render(() => (
    <LoginSection
      apiUrl="https://api.test"
      result={result()}
      onClaimed={() => {}}
      onMemberChange={(update) => setResult(update(result()))}
    />
  ));
  fireEvent.click(await view.findByRole("button", { name: "Link" }, { timeout: 3000 }));
  await view.findByText("✓ Linked");
  expect(await view.findByText(/any wedding emails go to its email address/)).toBeTruthy();

  fireEvent.click(view.getByRole("button", { name: "Unlink" }));
  await view.findByText("Link Chidi to @chidi?");
  expect(result().member).toEqual({ guestId: "g-chidi", email: own, delivery: "stopped" });
  expect(await view.findByText(/Wedding emails to it are stopped\./)).toBeTruthy();
});

it("asks who they are, with focus there, when they are neither guest", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      (typeof input === "string" ? input : input.toString()).endsWith("/api/account/link")
        ? Response.json({ error: "confirmation_required" }, { status: 422 })
        : new Response(null, { status: 204 }),
    ),
  );
  const [result, setResult] = createSignal<ClaimResult>(household);
  const view = render(() => (
    <LoginSection
      apiUrl="https://api.test"
      result={result()}
      onClaimed={() => {}}
      onMemberChange={(update) => setResult(update(result()))}
    />
  ));
  fireEvent.click(await view.findByRole("button", { name: "Link" }, { timeout: 3000 }));
  fireEvent.click(await view.findByRole("button", { name: "No, I’m not Chidi" }));
  const asks = await view.findByText("Who are you?");
  expect(result().member).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(asks));
});
