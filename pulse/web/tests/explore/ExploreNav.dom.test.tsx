import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { vi, describe, it, expect, afterEach, beforeEach } from "vitest";

import { authState, fakeSession } from "../helpers/auth";
import { renderRouted } from "../helpers/router";

vi.hoisted(() => vi.stubEnv("TZ", "America/Los_Angeles"));

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../helpers/auth");
  return rpAuthSolidMock();
});

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../helpers/toast");
  return toastMock();
});

const { ExploreNav } = await import("../../src/explore/ExploreNav");

const render = renderRouted;

describe("ExploreNav — unauthenticated", () => {
  beforeEach(() => {
    authState.session = null;
  });
  afterEach(cleanup);

  it("shows only Home tab when logged out", () => {
    const { getByText, queryByText } = render(() => (
      <ExploreNav query="" onQueryChange={() => {}} />
    ));
    expect(getByText("Home")).toBeTruthy();
    expect(queryByText("Calendar")).toBeNull();
    expect(queryByText("Hosting")).toBeNull();
  });

  it("does not render Host button or notification bell", () => {
    const { queryByText, queryByTitle } = render(() => (
      <ExploreNav query="" onQueryChange={() => {}} />
    ));
    expect(queryByText("Host")).toBeNull();
    expect(queryByTitle("Notifications")).toBeNull();
  });

  it("renders live count stat when provided and > 0", () => {
    const { getByText } = render(() => (
      <ExploreNav query="" onQueryChange={() => {}} liveCount={3} />
    ));
    expect(getByText("3")).toBeTruthy();
    expect(getByText("happening now")).toBeTruthy();
  });

  it("omits live count stat when 0", () => {
    const { queryByText } = render(() => (
      <ExploreNav query="" onQueryChange={() => {}} liveCount={0} />
    ));
    expect(queryByText("happening now")).toBeNull();
  });

  it("omits stats when not provided", () => {
    const { queryByText } = render(() => <ExploreNav query="" onQueryChange={() => {}} />);
    expect(queryByText("events nearby")).toBeNull();
    expect(queryByText("happening now")).toBeNull();
  });
});

describe("ExploreNav — the hero's words, on the reader's clock", () => {
  beforeEach(() => {
    authState.session = null;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it.each([
    ["2026-11-14T11:00:00Z", "Good morning", "Saturday, Nov 14", "nearby late tonight."],
    ["2026-11-14T17:00:00Z", "Good morning", "Saturday, Nov 14", "nearby this morning."],
    ["2026-11-14T22:00:00Z", "Good afternoon", "Saturday, Nov 14", "nearby this afternoon."],
    ["2026-11-15T02:00:00Z", "Good evening", "Saturday, Nov 14", "nearby this evening."],
    ["2026-11-15T06:00:00Z", "Good evening", "Saturday, Nov 14", "nearby tonight."],
  ])("at %s says %s, %s, %s", (now, greeting, date, when) => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: isoToEpochMilliseconds(now) });
    const { container, getByRole } = render(() => <ExploreNav query="" onQueryChange={() => {}} />);
    expect(getByRole("heading", { level: 1 }).textContent).toContain(when);
    expect(container.textContent).toContain(greeting);
    expect(container.textContent).toContain(date);
  });
});

describe("ExploreNav — authenticated", () => {
  beforeEach(() => {
    authState.session = fakeSession();
  });
  afterEach(cleanup);

  it("has a disabled Hosting tab with aria-disabled and tabindex", () => {
    const { getByText } = render(() => <ExploreNav query="" onQueryChange={() => {}} />);
    const hostingTab = getByText("Hosting").closest("button");
    expect(hostingTab).toHaveAttribute("aria-disabled", "true");
    expect(hostingTab).toHaveAttribute("tabindex", "-1");
  });

  it("does not render the sign-in button", () => {
    const { queryByText } = render(() => <ExploreNav query="" onQueryChange={() => {}} />);
    expect(queryByText("Continue with musubi")).toBeNull();
  });

  it("includes greeting with user name in hero", () => {
    const { container } = render(() => <ExploreNav query="" onQueryChange={() => {}} />);
    const hero = container.querySelector("header");
    expect(hero?.textContent).toContain("Maya");
  });
});
