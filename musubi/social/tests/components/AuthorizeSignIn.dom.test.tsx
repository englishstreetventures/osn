import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@osn/auth-ui/SignIn", () => ({
  SignIn: (props: { onSuccess?: () => void; onHoldChange?: (hold: object | null) => void }) => (
    <div data-testid="signin">
      <button type="button" onClick={() => props.onSuccess?.()}>
        complete sign-in
      </button>
      <button type="button" onClick={() => props.onHoldChange?.({})}>
        hold a recovery session
      </button>
      <button type="button" onClick={() => props.onHoldChange?.(null)}>
        let it go
      </button>
    </div>
  ),
}));
vi.mock("@osn/auth-ui/Register", () => ({
  Register: (props: { onSuccess?: () => void }) => (
    <div data-testid="register">
      <button type="button" onClick={() => props.onSuccess?.()}>
        complete registration
      </button>
    </div>
  ),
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

afterEach(() => cleanup());

describe("<AuthorizeSignIn />", () => {
  it("reports success from whichever half ran", async () => {
    const onSuccess = vi.fn();
    const { unmount } = render(() => (
      <AuthorizeSignIn initialMode="register" onSuccess={onSuccess} />
    ));
    fireEvent.click(await screen.findByRole("button", { name: /complete registration/i }));
    expect(onSuccess).toHaveBeenCalledTimes(1);
    unmount();

    render(() => <AuthorizeSignIn initialMode="signIn" onSuccess={onSuccess} />);
    fireEvent.click(screen.getByRole("button", { name: /complete sign-in/i }));
    expect(onSuccess).toHaveBeenCalledTimes(2);
  });

  it("hides Create one while sign-in holds a recovery session", () => {
    render(() => <AuthorizeSignIn initialMode="signIn" onSuccess={() => {}} />);
    expect(screen.getByRole("button", { name: "Create one" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "hold a recovery session" }));
    expect(screen.queryByRole("button", { name: "Create one" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "let it go" }));
    expect(screen.getByRole("button", { name: "Create one" })).toBeTruthy();
  });

  it("tells the page when sign-in takes and lets go of a recovery session", () => {
    const onHoldChange = vi.fn();
    render(() => (
      <AuthorizeSignIn initialMode="signIn" onSuccess={() => {}} onHoldChange={onHoldChange} />
    ));
    fireEvent.click(screen.getByRole("button", { name: "hold a recovery session" }));
    fireEvent.click(screen.getByRole("button", { name: "let it go" }));
    expect(onHoldChange.mock.calls.map(([held]) => held)).toEqual([false, true, false]);
  });
});
