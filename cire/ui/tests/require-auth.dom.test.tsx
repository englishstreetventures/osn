import type { RpSession, SessionFailureReason } from "@shared/rp-auth";
import { AuthContext, type RpAuthContextValue } from "@shared/rp-auth/solid";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import RequireAuth from "../src/require-auth";

afterEach(cleanup);

const SESSION: RpSession = {
  osnProfileId: "usr_rosa",
  email: null,
  handle: "rosa",
  displayName: "Rosa",
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00Z",
};

function gate(first: RpSession | null | undefined, error: SessionFailureReason | null = null) {
  const [session, setSession] = createSignal<RpSession | null | undefined>(first);
  const [sessionError, setSessionError] = createSignal<SessionFailureReason | null>(error);
  const onSignedOut = vi.fn();
  const auth: RpAuthContextValue = {
    session,
    sessionError,
    dropSession: vi.fn(),
    activeProfileId: () => session()?.osnProfileId ?? null,
    authFetch: vi.fn(),
    signIn: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(async () => {
      setSessionError(null);
      setSession(SESSION);
      return SESSION;
    }),
  };
  render(() => (
    <AuthContext value={auth}>
      <RequireAuth
        frame={(props) => <main class="page-frame">{props.children}</main>}
        onSignedOut={onSignedOut}
      >
        <p>the portal</p>
      </RequireAuth>
    </AuthContext>
  ));
  flush();
  return { auth, onSignedOut, setSession };
}

const portal = () => screen.queryByText("the portal");

describe("RequireAuth", () => {
  it("draws the portal alone for a signed-in person", () => {
    const { onSignedOut } = gate(SESSION);
    expect(portal()).not.toBeNull();
    expect(screen.queryByRole("main")).toBeNull();
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it("says it is checking until the first answer, in the portal's own frame", () => {
    const { onSignedOut } = gate(undefined);
    expect(portal()).toBeNull();
    expect(screen.getByRole("main").className).toBe("page-frame");
    expect(screen.getByRole("status").textContent).toBe("Checking session…");
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it("hands a signed-out person over once, and shows no portal", () => {
    const { onSignedOut } = gate(null);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(portal()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers no retry to a signed-out person whose latest check failed", () => {
    const { onSignedOut } = gate(null, "server");
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("hands over a person whose session ends while the portal is open", () => {
    const { onSignedOut, setSession } = gate(SESSION);
    setSession(null);
    flush();
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(portal()).toBeNull();
  });

  it("offers a retry when the session could not be read, and opens the portal once it can", async () => {
    const { auth, onSignedOut } = gate(undefined, "network");
    expect(screen.getByRole("main").className).toBe("page-frame");
    expect(screen.getByRole("alert").textContent).toMatch(/couldn't reach cire/i);
    expect(onSignedOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("the portal")).toBeTruthy();
    expect(auth.refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the portal open for a signed-in person when a later check fails", () => {
    gate(SESSION, "server");
    expect(portal()).not.toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
