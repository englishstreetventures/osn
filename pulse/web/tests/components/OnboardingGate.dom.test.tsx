import { createMemoryHistory, MemoryRouter, Route, useLocation } from "@solidjs/router";
import { cleanup, render as _baseRender } from "@solidjs/testing-library";
import { createEffect } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { authState, fakeSession } from "../helpers/auth";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../helpers/auth");
  return rpAuthSolidMock();
});

const mockFetchStatus = vi.fn();
const mockIsSkipped = vi.fn((..._a: unknown[]) => false);
vi.mock("../../src/lib/onboarding", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/onboarding")>(
    "../../src/lib/onboarding",
  );
  return {
    ...actual,
    fetchOnboardingStatus: (...a: unknown[]) => mockFetchStatus(...a),
    isOnboardingResolvedThisSession: (...a: unknown[]) => mockIsSkipped(...a),
  };
});

import { OnboardingGate } from "../../src/components/OnboardingGate";

let lastPathname = "";
function PathProbe() {
  const location = useLocation();
  createEffect(() => {
    lastPathname = location.pathname;
  });
  return null;
}

function RouterRoot(props: { children?: unknown }) {
  return (
    <>
      <OnboardingGate />
      <PathProbe />
      {props.children}
    </>
  );
}

const mountWithHistory = (history: ReturnType<typeof createMemoryHistory>) =>
  _baseRender(() => (
    <MemoryRouter history={history} root={RouterRoot}>
      <Route path="*" component={() => null} />
    </MemoryRouter>
  ));

const renderAt = (initialPath: string) => {
  const history = createMemoryHistory();
  history.set({ value: initialPath, replace: true });
  return mountWithHistory(history);
};

const settle = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const FETCH_SETTLE_MS = 50;

function answerWith(status: unknown): Promise<void> {
  const called = Promise.withResolvers<void>();
  mockFetchStatus.mockImplementation(async () => {
    called.resolve();
    return status;
  });
  return called.promise;
}

describe("OnboardingGate", () => {
  beforeEach(() => {
    authState.session = fakeSession();
    mockFetchStatus.mockReset();
    mockIsSkipped.mockReset();
    mockIsSkipped.mockReturnValue(false);
    lastPathname = "";
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("does not fetch and does not navigate when there is no session", async () => {
    vi.useFakeTimers();
    authState.session = null;
    renderAt("/");
    await settle(10);
    expect(mockFetchStatus).not.toHaveBeenCalled();
    expect(lastPathname).toBe("/");
  });

  it("does NOT redirect when already on /welcome even if onboarding incomplete (avoids loop)", async () => {
    vi.useFakeTimers();
    const fetched = answerWith({
      completedAt: null,
      interests: [],
      notificationsOptIn: false,
      eventRemindersOptIn: false,
      notificationsPerm: "prompt",
      locationPerm: "prompt",
    });
    renderAt("/welcome");
    await fetched;
    await settle(FETCH_SETTLE_MS);
    await settle(20);
    expect(lastPathname).toBe("/welcome");
  });

  it("fetches at most once per session even when the user navigates between routes", async () => {
    vi.useFakeTimers();
    const fetched = answerWith({
      completedAt: new Date().toISOString(),
      interests: [],
      notificationsOptIn: false,
      eventRemindersOptIn: false,
      notificationsPerm: "granted",
      locationPerm: "granted",
    });
    const history = createMemoryHistory();
    history.set({ value: "/", replace: true });
    mountWithHistory(history);
    await fetched;
    expect(mockFetchStatus).toHaveBeenCalledTimes(1);
    await settle(FETCH_SETTLE_MS);
    history.set({ value: "/welcome" });
    await settle(20);
    history.set({ value: "/" });
    await settle(20);
    expect(mockFetchStatus).toHaveBeenCalledTimes(1);
  });

  const INCOMPLETE = {
    completedAt: null,
    interests: [],
    notificationsOptIn: false,
    eventRemindersOptIn: false,
    notificationsPerm: "prompt",
    locationPerm: "prompt",
  };

  const resolvedWhileFetching = (profileId: string) => {
    let resolved: string | null = null;
    mockIsSkipped.mockImplementation((id) => id === resolved);
    const called = Promise.withResolvers<void>();
    mockFetchStatus.mockImplementation(async () => {
      resolved = profileId;
      called.resolve();
      return INCOMPLETE;
    });
    return called.promise;
  };

  it("redirects to /welcome when the flag holds another profile", async () => {
    vi.useFakeTimers();
    const fetched = resolvedWhileFetching("usr_someone_else");
    renderAt("/");
    await fetched;
    await settle(FETCH_SETTLE_MS);
    expect(lastPathname).toBe("/welcome");
  });

  it("stays put when the flag is set for the signed-in profile while its status loads", async () => {
    vi.useFakeTimers();
    const fetched = resolvedWhileFetching("usr_test");
    renderAt("/");
    await fetched;
    await settle(FETCH_SETTLE_MS);
    expect(lastPathname).toBe("/");
  });

  it("does not fetch when the session-skip flag is set", async () => {
    vi.useFakeTimers();
    mockIsSkipped.mockReturnValue(true);
    renderAt("/");
    await settle(10);
    expect(mockIsSkipped).toHaveBeenCalledWith("usr_test");
    expect(mockFetchStatus).not.toHaveBeenCalled();
    expect(lastPathname).toBe("/");
  });

  it("does NOT redirect when onboarding is already complete", async () => {
    vi.useFakeTimers();
    const fetched = answerWith({
      completedAt: new Date().toISOString(),
      interests: ["music"],
      notificationsOptIn: true,
      eventRemindersOptIn: true,
      notificationsPerm: "granted",
      locationPerm: "granted",
    });
    renderAt("/");
    await fetched;
    await settle(FETCH_SETTLE_MS);
    await settle(20);
    expect(lastPathname).toBe("/");
  });

  it("does NOT redirect when fetch returns null (auth or transport error)", async () => {
    vi.useFakeTimers();
    const fetched = answerWith(null);
    renderAt("/");
    await fetched;
    await settle(FETCH_SETTLE_MS);
    await settle(20);
    expect(lastPathname).toBe("/");
  });
});
