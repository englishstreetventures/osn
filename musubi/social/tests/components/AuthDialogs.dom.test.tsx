import { AuthContext } from "@osn/client/solid";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { createSignal, type Accessor } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

const pendingRecovery = vi.hoisted(() => ({ value: false }));

vi.mock("@osn/auth-ui/pending-recovery", () => ({
  hasPendingRecovery: () => pendingRecovery.value,
}));
vi.mock("@osn/auth-ui/SignIn", () => ({
  SignIn: (props: { onSuccess?: () => void; productName: string }) => (
    <div data-testid="signin">
      <span data-testid="signin-product-name">{props.productName}</span>
      <button type="button" data-testid="signin-finished" onClick={() => props.onSuccess?.()}>
        finish
      </button>
    </div>
  ),
}));
const pendingSignUp = vi.hoisted(() => ({
  value: false,
  forgetDraft: vi.fn(),
  forgetEnrolling: vi.fn(),
}));

vi.mock("@osn/auth-ui/pending-sign-up", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@osn/auth-ui/pending-sign-up")>()),
  hasPendingSignUp: () => pendingSignUp.value,
  forgetDraft: pendingSignUp.forgetDraft,
  forgetEnrolling: pendingSignUp.forgetEnrolling,
}));
vi.mock("@osn/auth-ui/Register", () => ({
  Register: (props: { onSuccess?: () => void; productName: string }) => (
    <div data-testid="register">
      <span data-testid="register-product-name">{props.productName}</span>
      <button type="button" data-testid="register-finished" onClick={() => props.onSuccess?.()}>
        finish
      </button>
    </div>
  ),
}));
vi.mock("../../src/lib/authClients", () => ({
  loginClient: {},
  recoveryClient: {},
  registrationClient: {},
  passkeysClient: {},
  stepUpClient: {},
}));

import { AuthDialogs } from "../../src/components/AuthDialogs";

function resource<T>(read: Accessor<T>) {
  return Object.assign(read, {
    state: "ready",
    loading: false,
    error: undefined,
    latest: null,
    refetch: () => {},
    mutate: () => {},
  });
}

function makeAuth(session: Accessor<unknown>) {
  const authValue = {
    sessionError: () => undefined,
    session: resource(session),
    profiles: resource(() => null),
    activeProfileId: () => null,
    logout: () => Promise.resolve(),
    adoptSession: () => Promise.resolve(),
    switchProfile: () => Promise.reject(new Error("unused")),
    createProfile: () => Promise.reject(new Error("unused")),
    deleteProfile: () => Promise.resolve(),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext; full interface fidelity not required
  return authValue as any;
}

const SAMPLE_SESSION = { accessToken: "tkn", idToken: null, expiresAt: 0, scopes: [] };

function renderDialogs(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext value
  auth: any,
  open: { signIn?: boolean; register?: boolean },
  handlers: {
    onShowRegisterChange?: (open: boolean) => void;
    onShowSignInChange?: (open: boolean) => void;
  } = {},
) {
  return render(() => (
    <AuthContext value={auth}>
      <AuthDialogs
        showRegister={open.register ?? false}
        onShowRegisterChange={handlers.onShowRegisterChange ?? (() => {})}
        showSignIn={open.signIn ?? false}
        onShowSignInChange={handlers.onShowSignInChange ?? (() => {})}
      />
    </AuthContext>
  ));
}

afterEach(() => {
  cleanup();
  pendingSignUp.value = false;
  pendingRecovery.value = false;
});

describe("<AuthDialogs /> — close-on-session invariant", () => {
  it("never renders an auth dialog once a session exists", () => {
    renderDialogs(
      makeAuth(() => SAMPLE_SESSION),
      { signIn: true, register: true },
    );
    expect(screen.queryByTestId("signin")).toBeNull();
    expect(screen.queryByTestId("register")).toBeNull();
  });

  it("closes the register dialog when registration reports success", async () => {
    const onShowRegisterChange = vi.fn();
    renderDialogs(
      makeAuth(() => null),
      { register: true },
      { onShowRegisterChange },
    );
    fireEvent.click(await screen.findByTestId("register-finished"));
    expect(onShowRegisterChange).toHaveBeenCalledWith(false);
  });

  it("closes the sign-in dialog when sign-in reports success", () => {
    const onShowSignInChange = vi.fn();
    renderDialogs(
      makeAuth(() => null),
      { signIn: true },
      { onShowSignInChange },
    );
    fireEvent.click(screen.getByTestId("signin-finished"));
    expect(onShowSignInChange).toHaveBeenCalledWith(false);
  });

  it("clears both open flags the moment a session appears", async () => {
    const [session, setSession] = createSignal<unknown>(null);
    const onShowRegisterChange = vi.fn();
    const onShowSignInChange = vi.fn();
    renderDialogs(
      makeAuth(session),
      { register: true, signIn: true },
      { onShowRegisterChange, onShowSignInChange },
    );
    expect(onShowRegisterChange).not.toHaveBeenCalled();
    expect(onShowSignInChange).not.toHaveBeenCalled();

    setSession(SAMPLE_SESSION);
    await Promise.resolve();

    expect(onShowRegisterChange).toHaveBeenCalledWith(false);
    expect(onShowSignInChange).toHaveBeenCalledWith(false);
  });

  it("clears only the flag that was set, and none when both are shut", async () => {
    const [session, setSession] = createSignal<unknown>(null);
    const onShowRegisterChange = vi.fn();
    const onShowSignInChange = vi.fn();
    renderDialogs(
      makeAuth(session),
      { register: true },
      { onShowRegisterChange, onShowSignInChange },
    );

    setSession(SAMPLE_SESSION);
    await Promise.resolve();

    expect(onShowRegisterChange).toHaveBeenCalledWith(false);
    expect(onShowSignInChange).not.toHaveBeenCalled();
  });

  it("touches neither flag when a session arrives with both dialogs shut", async () => {
    const [session, setSession] = createSignal<unknown>(null);
    const onShowRegisterChange = vi.fn();
    const onShowSignInChange = vi.fn();
    renderDialogs(makeAuth(session), {}, { onShowRegisterChange, onShowSignInChange });

    setSession(SAMPLE_SESSION);
    await Promise.resolve();

    expect(onShowRegisterChange).not.toHaveBeenCalled();
    expect(onShowSignInChange).not.toHaveBeenCalled();
  });
});

describe("<AuthDialogs /> — a sign-up waiting on its link", () => {
  it("opens nothing when there is no waiting sign-up, or a session already exists", () => {
    const onShowRegisterChange = vi.fn();
    renderDialogs(
      makeAuth(() => null),
      {},
      { onShowRegisterChange },
    );
    cleanup();
    pendingSignUp.value = true;
    renderDialogs(
      makeAuth(() => SAMPLE_SESSION),
      {},
      { onShowRegisterChange },
    );
    expect(onShowRegisterChange).not.toHaveBeenCalledWith(true);
  });
});
