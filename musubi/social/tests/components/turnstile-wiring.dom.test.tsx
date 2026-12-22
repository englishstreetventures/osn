import { AuthContext } from "@osn/client/solid";
import { cleanup, fireEvent, render, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const SITEKEY = "0x4AAAAAAAtestsitekey";
const PRODUCT_NAME = "Musubi";
const THEME = "light";

interface Captured {
  turnstileSiteKey?: string;
  turnstileTheme?: string;
  productName: string;
}

const captured = vi.hoisted(() => ({
  signIn: [] as Captured[],
  register: [] as Captured[],
}));

vi.hoisted(() => {
  vi.stubEnv("VITE_TURNSTILE_SITEKEY", "0x4AAAAAAAtestsitekey");
});

vi.mock("@osn/auth-ui/SignIn", () => ({
  SignIn: (props: { turnstileSiteKey?: string; turnstileTheme?: string; productName: string }) => {
    captured.signIn.push({
      turnstileSiteKey: props.turnstileSiteKey,
      turnstileTheme: props.turnstileTheme,
      productName: props.productName,
    });
    return <div data-testid="signin" />;
  },
}));
vi.mock("@osn/auth-ui/pending-sign-up", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@osn/auth-ui/pending-sign-up")>()),
  hasPendingSignUp: () => false,
  forgetDraft: () => {},
  forgetEnrolling: () => {},
}));
vi.mock("@osn/auth-ui/Register", () => ({
  Register: (props: {
    turnstileSiteKey?: string;
    turnstileTheme?: string;
    productName: string;
  }) => {
    captured.register.push({
      turnstileSiteKey: props.turnstileSiteKey,
      turnstileTheme: props.turnstileTheme,
      productName: props.productName,
    });
    return <div data-testid="register" />;
  },
}));
vi.mock("@osn/client/solid", async () => {
  const actual = await vi.importActual<typeof import("@osn/client/solid")>("@osn/client/solid");
  return {
    ...actual,
    AuthProvider: (props: { children?: unknown }) => props.children,
  };
});
vi.mock("../../src/lib/authClients", () => ({
  loginClient: {},
  recoveryClient: {},
  registrationClient: {},
  passkeysClient: {},
  stepUpClient: {},
}));

import { AuthorizeSignIn } from "../../src/components/AuthorizeSignIn";
import { ShellDialogsProvider, useShellDialogs } from "../../src/components/ShellDialogs";
import { Sidebar } from "../../src/components/Sidebar";
import { setThemePref } from "../../src/lib/theme";

function signedOutAuth() {
  const resource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: null,
      refetch: () => {},
      mutate: () => {},
    });
  return {
    sessionError: () => undefined,
    session: resource(null),
    profiles: resource(null),
    activeProfileId: () => null,
    login: () => undefined,
    logout: () => Promise.resolve(),
    handleCallback: () => Promise.resolve(),
    adoptSession: () => Promise.resolve(),
    switchProfile: () => Promise.reject(new Error("no session")),
    createProfile: () => Promise.reject(new Error("no session")),
    deleteProfile: () => Promise.resolve(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext; full interface fidelity not required
  } as any;
}

beforeAll(async () => {
  let load: (() => Promise<void>) | undefined;
  const { unmount } = render(() => (
    <AuthContext value={signedOutAuth()}>
      <ShellDialogsProvider>
        {(() => {
          load = useShellDialogs().load;
          return null;
        })()}
      </ShellDialogsProvider>
    </AuthContext>
  ));
  await load!();
  unmount();
});

beforeEach(() => {
  setThemePref(THEME);
  captured.signIn.length = 0;
  captured.register.length = 0;
});

afterEach(() => {
  cleanup();
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("TURNSTILE_SITEKEY", () => {
  it.each([
    ["", "unset variable"],
    ["   ", "whitespace-only variable"],
  ])("normalises a blank sitekey (%j, %s) to undefined", async (blank) => {
    vi.resetModules();
    vi.stubEnv("VITE_TURNSTILE_SITEKEY", blank);
    const fresh = await import("../../src/lib/auth");
    expect(fresh.TURNSTILE_SITEKEY).toBeUndefined();
    vi.stubEnv("VITE_TURNSTILE_SITEKEY", SITEKEY);
  });
});

describe("Turnstile sitekey and product name reach every ceremony call site", () => {
  it("passes both to <SignIn /> on the consent screen (default, sign-in mode)", () => {
    render(() => <AuthorizeSignIn onSuccess={() => {}} />);
    expect(captured.signIn).toEqual([
      { turnstileSiteKey: SITEKEY, turnstileTheme: THEME, productName: PRODUCT_NAME },
    ]);
    expect(captured.register).toEqual([]);
  });

  it("passes both to <Register /> on the consent screen (register mode)", async () => {
    render(() => <AuthorizeSignIn initialMode="register" onSuccess={() => {}} />);
    await waitFor(() => expect(captured.register).toHaveLength(1));
    expect(captured.register).toEqual([
      { turnstileSiteKey: SITEKEY, turnstileTheme: THEME, productName: PRODUCT_NAME },
    ]);
    expect(captured.signIn).toEqual([]);
  });

  it("passes both to the shell's <SignIn /> and <Register /> dialogs", async () => {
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
        wrapper: (props) => <AuthContext value={signedOutAuth()}>{props.children}</AuthContext>,
      },
    );

    fireEvent.click(result.getByText("Sign in"));
    await waitFor(() => expect(captured.signIn.length).toBeGreaterThan(0));
    expect(
      captured.signIn.every(
        (c) => c.turnstileSiteKey === SITEKEY && c.productName === PRODUCT_NAME,
      ),
    ).toBe(true);

    fireEvent.click(result.getByText("Create account"));
    await waitFor(() => expect(captured.register.length).toBeGreaterThan(0));
    expect(
      captured.register.every(
        (c) => c.turnstileSiteKey === SITEKEY && c.productName === PRODUCT_NAME,
      ),
    ).toBe(true);
  });
});
