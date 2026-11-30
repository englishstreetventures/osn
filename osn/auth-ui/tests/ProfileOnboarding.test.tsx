// @vitest-environment happy-dom
import { render, cleanup, screen, fireEvent } from "@solidjs/testing-library";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

const DISMISSED_KEY = "@osn/ui:profile_onboarding_dismissed";

const hoisted = vi.hoisted(() => {
  return {
    session: vi.fn((): { accessToken: string } | null => ({ accessToken: "tok" })),
    profiles: vi.fn(() => [
      { id: "p_1", handle: "alice", email: "a@b.com", displayName: null, avatarUrl: null },
    ]),
  };
});

vi.mock("@osn/client/solid", () => ({
  useAuth: () => ({
    session: hoisted.session,
    profiles: hoisted.profiles,
  }),
}));

import { ProfileOnboarding } from "../src/ProfileOnboarding";

describe("ProfileOnboarding", () => {
  beforeEach(() => {
    localStorage.removeItem(DISMISSED_KEY);
    hoisted.session.mockReturnValue({ accessToken: "tok" });
    hoisted.profiles.mockReturnValue([
      { id: "p_1", handle: "alice", email: "a@b.com", displayName: null, avatarUrl: null },
    ]);
  });

  afterEach(() => {
    cleanup();
  });

  it("does not render when user has multiple profiles", () => {
    hoisted.profiles.mockReturnValue([
      { id: "p_1", handle: "alice", email: "a@b.com", displayName: null, avatarUrl: null },
      { id: "p_2", handle: "bob", email: "b@b.com", displayName: null, avatarUrl: null },
    ]);
    render(() => <ProfileOnboarding onCreate={() => {}} />);
    expect(screen.queryByText("Add another profile")).toBeNull();
  });

  it("does not render when there is no session", () => {
    hoisted.session.mockReturnValue(null);
    render(() => <ProfileOnboarding onCreate={() => {}} />);
    expect(screen.queryByText("Add another profile")).toBeNull();
  });

  it("dismiss button hides card and persists to localStorage", () => {
    render(() => <ProfileOnboarding dismissible onCreate={() => {}} />);
    expect(screen.getByText("Add another profile")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Dismiss"));
    expect(screen.queryByText("Add another profile")).toBeNull();
    expect(localStorage.getItem(DISMISSED_KEY)).toBe("1");
  });

  it("does not render when previously dismissed", () => {
    localStorage.setItem(DISMISSED_KEY, "1");
    render(() => <ProfileOnboarding onCreate={() => {}} />);
    expect(screen.queryByText("Add another profile")).toBeNull();
  });
});
