import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const redirect = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/api", async () => ({
  ...(await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api")),
  redirectToLogin: () => redirect(),
}));
vi.mock("../../src/components/WeddingList", () => ({
  default: () => {
    const list = document.createElement("div");
    list.dataset.testid = "wedding-list";
    return list;
  },
}));

import OrganiserApp from "../../src/components/OrganiserApp";

const CHECKING = "Checking session…";
const LOADING = "Loading weddings…";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const signedIn = () =>
  json({
    signedIn: true,
    osnProfileId: "usr_owner",
    expiresAt: "2099-01-01T00:00:00Z",
  });
const signedOut = () => json({ signedIn: false });
const emptyList = () => json({ weddings: [] });

interface Sent {
  readonly signal: AbortSignal | null | undefined;
  readonly answer: (response: Response) => void;
  readonly fail: () => void;
}

let sessions: Sent[];
let lists: Sent[];

beforeEach(() => {
  sessions = [];
  lists = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    let resolve!: (response: Response) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<Response>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const sent = {
      signal: init?.signal,
      answer: resolve,
      fail: () => reject(new TypeError("Failed to fetch")),
    };
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    if (pathname.endsWith("/session")) sessions.push(sent);
    else if (pathname === "/api/organiser/weddings") lists.push(sent);
    return promise;
  });
});

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ reducedMotion: "no-preference" });
  redirect.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const visibilityOf = (words: string) => getComputedStyle(screen.getByText(words)).visibility;

function waitOut(words: string): void {
  const holds = document
    .getAnimations()
    .filter(
      (animation) =>
        animation instanceof CSSAnimation &&
        animation.animationName === "late-line" &&
        (animation.effect as KeyframeEffect).target?.contains(screen.getByText(words)),
    );
  expect(holds).toHaveLength(1);
  holds[0]!.currentTime = 2_100;
}

const painted = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

const listShown = () => screen.findByTestId("wedding-list");

describe("the portal's first load", () => {
  it("asks for the weddings beside the session, once, and shows neither line", async () => {
    render(() => <OrganiserApp />);
    await waitFor(() => expect([sessions.length, lists.length]).toEqual([1, 1]));
    expect(visibilityOf(CHECKING)).toBe("hidden");

    sessions[0]!.answer(signedIn());
    await screen.findByText(LOADING);
    expect(visibilityOf(LOADING)).toBe("hidden");

    lists[0]!.answer(emptyList());
    await listShown();
    expect(lists).toHaveLength(1);
  });

  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    it(`says what a slow load is waiting for, motion ${reducedMotion}`, async () => {
      await commands.emulateMedia({ reducedMotion });
      render(() => <OrganiserApp />);
      expect(visibilityOf(CHECKING)).toBe("hidden");
      waitOut(CHECKING);
      await expect.poll(() => visibilityOf(CHECKING)).toBe("visible");

      sessions[0]!.answer(signedIn());
      await screen.findByText(LOADING);
      expect(visibilityOf(LOADING)).toBe("hidden");
      waitOut(LOADING);
      await expect.poll(() => visibilityOf(LOADING)).toBe("visible");
    });
  }

  it("counts the session's wait towards the weddings line, so no blank falls between them", async () => {
    const now = performance.now.bind(performance);
    let later = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now() + later);
    render(() => <OrganiserApp />);
    later = 5_000;
    sessions[0]!.answer(signedIn());
    await screen.findByText(LOADING);
    await expect.poll(() => visibilityOf(LOADING)).toBe("visible");
  });

  it("shows an outage at once, drops the read sent with it, and reads again on a retry", async () => {
    render(() => <OrganiserApp />);
    sessions[0]!.fail();
    const again = await screen.findByRole("button", { name: "Try again" });
    expect(getComputedStyle(again).visibility).toBe("visible");
    expect(lists[0]!.signal?.aborted).toBe(true);

    await userEvent.click(again);
    await waitFor(() => expect(sessions).toHaveLength(2));
    sessions[1]!.answer(signedIn());
    await waitFor(() => expect(lists).toHaveLength(2));
    lists[1]!.answer(emptyList());
    await listShown();
    expect(redirect).not.toHaveBeenCalled();
  });

  for (const [how, fail] of [
    ["cannot be sent", (sent: Sent) => sent.fail()],
    ["answers 503", (sent: Sent) => sent.answer(new Response(null, { status: 503 }))],
  ] as const) {
    it(`reads the weddings again when the first read ${how}`, async () => {
      render(() => <OrganiserApp />);
      fail(lists[0]!);
      sessions[0]!.answer(signedIn());
      await waitFor(() => expect(lists).toHaveLength(2));
      lists[1]!.answer(emptyList());
      await listShown();
    });
  }

  for (const first of ["session", "weddings"] as const) {
    it(`sends a signed-out visitor to sign-in once, ${first} answered first`, async () => {
      render(() => <OrganiserApp />);
      const answers = [
        () => sessions[0]!.answer(signedOut()),
        () => lists[0]!.answer(new Response(null, { status: 401 })),
      ];
      if (first === "weddings") answers.reverse();
      answers[0]!();
      await waitFor(() => expect(redirect).toHaveBeenCalledTimes(1));
      answers[1]!();
      await painted();
      expect(redirect).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("wedding-list")).toBeNull();
      expect(screen.queryByText(LOADING)).toBeNull();
    });
  }
});
