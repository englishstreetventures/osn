import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));

import OrganiserApp from "../../src/components/OrganiserApp";
import { keepAnswers, keepCode, keptAnswers, keptCode } from "../../src/lib/removal-storage";
import { resetViewCaches } from "../test-support/view-caches";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const SESSION = {
  signedIn: true,
  osnProfileId: "usr_owner",
  displayName: "Alex Host",
  handle: "alex",
  email: null,
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00Z",
};

const WEDDING = {
  id: "wed_a",
  slug: "a",
  displayName: "Anna & Ben",
  role: "owner",
  tier: "ivory",
  entitlements: [],
  guestCap: 100,
};

const TICKET = {
  id: "sup_1",
  reference: "CS-7K4M2Q",
  status: "answered",
  about: { page: "host/help" },
  createdAt: 0,
  lastMessageAt: 1,
};

const RSVPS = "/api/organiser/weddings/wed_a/rsvps";

let live = true;
let asked: string[] = [];

const answers: Record<string, () => unknown> = {
  "/api/auth/session": () => SESSION,
  "/api/support": () => ({ on: true, unread: 0 }),
  "/api/organiser/weddings": () => ({ weddings: [WEDDING] }),
  [RSVPS]: () => ({ events: [] }),
  "/api/support/tickets/sup_1": () => ({ ticket: TICKET, messages: [] }),
};

async function cireApi(input: RequestInfo | URL): Promise<Response> {
  const { pathname } = new URL(String(input));
  asked.push(pathname);
  if (!live) return json({ error: "unauthorised" }, 401);
  const answer = answers[pathname];
  return answer ? json(answer()) : json({ error: "not_found" }, 404);
}

function start(hash: string) {
  history.replaceState(null, "", `/${hash}`);
  render(() => <OrganiserApp />);
  flush();
}

const comeBackLater = (minutes: number) => {
  vi.useFakeTimers({ now: epochMilliseconds() + minutes * 60_000, toFake: ["Date", "Temporal"] });
  onTestFinished(() => void vi.useRealTimers());
  window.dispatchEvent(new Event("focus"));
  document.dispatchEvent(new Event("visibilitychange"));
};

const settled = () => new Promise((drawn) => setTimeout(drawn));

beforeAll(async () => {
  await import("../../src/components/HelpDialog");
});

beforeEach(() => {
  live = true;
  asked = [];
  vi.stubGlobal("fetch", vi.fn(cireApi));
  vi.stubGlobal("requestIdleCallback", (work: () => void) => {
    queueMicrotask(work);
    return 1;
  });
  vi.stubGlobal("cancelIdleCallback", () => {});
});

afterEach(() => {
  cleanup();
  resetViewCaches();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

describe("the end of a session", () => {
  it("leaves a refused message on the page while the form is up, and the next read ends it", async () => {
    start("#/w/wed_a/guests/list");
    fireEvent.click(await screen.findByRole("button", { name: "Help with this page" }));
    fireEvent.input(await screen.findByLabelText("How can we help?"), {
      target: { value: "For my eyes" },
    });
    await waitFor(() => expect(asked).toContain(RSVPS));
    live = false;
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText(/You're signed out: copy your message/);

    asked = [];
    comeBackLater(20);
    await settled();
    expect(asked).toEqual([]);
    expect(window.location.pathname).toBe("/");
    expect(screen.getByLabelText<HTMLTextAreaElement>("How can we help?").value).toBe(
      "For my eyes",
    );

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    comeBackLater(25);
    await waitFor(() => expect(window.location.pathname).toBe("/login/"));
  });

  it("leaves a refused message on a request's own page too", async () => {
    start("#/help/sup_1");
    fireEvent.click(await screen.findByRole("button", { name: "Write again" }));
    fireEvent.input(await screen.findByLabelText("Your message"), {
      target: { value: "For my eyes" },
    });
    live = false;
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }));
    await screen.findByText(/You're signed out: copy your message/);
    asked = [];
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    comeBackLater(20);
    await settled();
    expect(asked).toEqual([]);
    expect(screen.getByLabelText<HTMLTextAreaElement>("Your message").value).toBe("For my eyes");
  });

  it("goes as a sign-out here does when another tab signs out", async () => {
    keepCode("Zx9_confirmed_code");
    keepAnswers({ answered: ["wed_a"], deleteEverything: true });
    start("#/w/wed_a/guests/list");
    await screen.findByRole("button", { name: "Help with this page" });
    window.dispatchEvent(
      new StorageEvent("storage", { key: "rp-auth.signed-out-at", newValue: "1" }),
    );
    flush();
    await waitFor(() => expect(window.location.pathname).toBe("/login/"));
    expect(window.location.search).toBe("");
    expect([keptCode(), keptAnswers()]).toEqual([null, null]);
  });
});
