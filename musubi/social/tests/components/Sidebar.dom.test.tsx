import { AuthContext } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, describe, expect, it } from "vitest";

import { ShellDialogsProvider } from "../../src/components/ShellDialogs";
import { Sidebar } from "../../src/components/Sidebar";

function renderSidebar() {
  const authValue = {
    sessionError: () => undefined,
    session: Object.assign(
      () => ({
        accessToken: "tkn",
        idToken: null,
        expiresAt: epochMilliseconds() + 60_000,
        scopes: [],
      }),
      {
        state: "ready",
        loading: false,
        error: undefined,
        latest: null,
        refetch: () => {},
        mutate: () => {},
      },
    ),
    profiles: Object.assign(
      () => [
        {
          id: "usr_1",
          handle: "alice",
          displayName: "Alice",
          email: "a@b.com",
          avatarUrl: null,
        },
      ],
      {
        state: "ready",
        loading: false,
        error: undefined,
        latest: null,
        refetch: () => {},
        mutate: () => {},
      },
    ),
    activeProfileId: () => "usr_1",
    logout: () => Promise.resolve(),
    adoptSession: () => Promise.resolve(),
    switchProfile: () =>
      Promise.resolve({
        session: {
          accessToken: "t",
          idToken: null,
          expiresAt: 0,
          scopes: [],
        },
        profile: {
          id: "usr_1",
          handle: "alice",
          displayName: "Alice",
          email: "a@b.com",
          avatarUrl: null,
        },
      }),
    createProfile: () =>
      Promise.resolve({
        id: "usr_1",
        handle: "alice",
        displayName: "Alice",
        email: "a@b.com",
        avatarUrl: null,
      }),
    deleteProfile: () => Promise.resolve(),
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext; full interface fidelity not required for this test
  const value = authValue as any;

  return renderAt(
    "/",
    [
      {
        path: "*",
        component: () => (
          <ShellDialogsProvider>
            <Sidebar />
          </ShellDialogsProvider>
        ),
      },
    ],
    {
      wrapper: (props) => <AuthContext value={value}>{props.children}</AuthContext>,
    },
  );
}

afterEach(() => {
  cleanup();
});

describe("<Sidebar /> — authenticated avatar menu", () => {
  it("carries the shell search field, and no redundant Search nav link", () => {
    const result = renderSidebar();
    expect(result.getByRole("combobox")).toBeDefined();
    expect(result.queryByText("Search")).toBeNull();
  });
});

describe("<Sidebar /> — unauthenticated", () => {
  it("shows Create account and Sign in buttons when no session", () => {
    const authValue = {
      sessionError: () => undefined,
      session: Object.assign(() => null, {
        state: "ready",
        loading: false,
        error: undefined,
        latest: null,
        refetch: () => {},
        mutate: () => {},
      }),
      profiles: Object.assign(() => null, {
        state: "ready",
        loading: false,
        error: undefined,
        latest: null,
        refetch: () => {},
        mutate: () => {},
      }),
      activeProfileId: () => null,
      login: () => undefined,
      logout: () => Promise.resolve(),
      handleCallback: () => Promise.resolve(),
      adoptSession: () => Promise.resolve(),
      switchProfile: () => Promise.reject(new Error("no session")),
      createProfile: () => Promise.reject(new Error("no session")),
      deleteProfile: () => Promise.resolve(),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    const value = authValue as any;

    const result = renderAt(
      "/",
      [
        {
          path: "*",
          component: () => (
            <ShellDialogsProvider>
              <Sidebar />
            </ShellDialogsProvider>
          ),
        },
      ],
      {
        wrapper: (props) => <AuthContext value={value}>{props.children}</AuthContext>,
      },
    );

    expect(result.getByText("Create account")).toBeDefined();
    expect(result.getByText("Sign in")).toBeDefined();
    expect(result.queryByRole("combobox")).toBeNull();
  });
});
