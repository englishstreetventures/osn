// @vitest-environment happy-dom
import { render, cleanup, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { vi, describe, it, expect, afterEach } from "vitest";

vi.mock("@osn/client/solid", () => ({
  useAuth: () => ({ adoptSession: vi.fn(), refreshHeldSession: vi.fn(), logout: vi.fn() }),
}));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  startRegistration: vi.fn(),
  startAuthentication: vi.fn(),
}));
vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import type { LoginClient, RecoveryClient, RegistrationClient } from "@osn/client";

import { Register } from "../src/Register";
import { SignIn } from "../src/SignIn";
import { TurnstileWidget } from "../src/TurnstileWidget";

/**
 * The host picks the challenge's theme: the views pass `turnstileTheme` to the
 * widget, which hands it to Turnstile's `render` call. A host that sets none
 * gets `"auto"`, the device's own scheme.
 */

type RenderOptions = { theme?: string };

function stubTurnstile() {
  const render = vi.fn(
    (_el: HTMLElement, _opts: RenderOptions) => `wid-${render.mock.calls.length}`,
  );
  const remove = vi.fn();
  (globalThis as unknown as { turnstile?: unknown }).turnstile = {
    render: draw,
    remove,
    reset: vi.fn(),
  };
  return { render: draw, remove };
}

afterEach(() => {
  cleanup();
  delete (globalThis as unknown as { turnstile?: unknown }).turnstile;
  document.getElementById("cf-turnstile-script")?.remove();
});

const none = {} as never;

describe("turnstileTheme reaches Turnstile's render call", () => {
  it("Register: dark", async () => {
    const ts = stubTurnstile();
    render(() => (
      <Register
        host="page"
        client={none as RegistrationClient}
        turnstileSiteKey="0x4AAAtest"
        turnstileTheme="dark"
        productName="Musubi"
        legal={{ termsHref: "/terms", privacyHref: "/privacy" }}
        onCancel={() => {}}
      />
    ));
    await waitFor(() => expect(ts.render).toHaveBeenCalledTimes(1));
    expect(ts.render.mock.calls[0]![1].theme).toBe("dark");
  });

  it("Register: light", async () => {
    const ts = stubTurnstile();
    render(() => (
      <Register
        host="page"
        client={none as RegistrationClient}
        turnstileSiteKey="0x4AAAtest"
        turnstileTheme="light"
        productName="Musubi"
        legal={{ termsHref: "/terms", privacyHref: "/privacy" }}
        onCancel={() => {}}
      />
    ));
    await waitFor(() => expect(ts.render).toHaveBeenCalledTimes(1));
    expect(ts.render.mock.calls[0]![1].theme).toBe("light");
  });

  it("Register: auto when the host sets none", async () => {
    const ts = stubTurnstile();
    render(() => (
      <Register
        host="page"
        client={none as RegistrationClient}
        turnstileSiteKey="0x4AAAtest"
        productName="Musubi"
        legal={{ termsHref: "/terms", privacyHref: "/privacy" }}
        onCancel={() => {}}
      />
    ));
    await waitFor(() => expect(ts.render).toHaveBeenCalledTimes(1));
    expect(ts.render.mock.calls[0]![1].theme).toBe("auto");
  });

  it("SignIn: dark", async () => {
    const ts = stubTurnstile();
    render(() => (
      <SignIn
        host="page"
        client={none as LoginClient}
        recoveryClient={none as RecoveryClient}
        turnstileSiteKey="0x4AAAtest"
        turnstileTheme="dark"
        productName="Musubi"
      />
    ));
    await waitFor(() => expect(ts.render).toHaveBeenCalledTimes(1));
    expect(ts.render.mock.calls[0]![1].theme).toBe("dark");
  });
});

describe("TurnstileWidget follows a theme that changes while it is shown", () => {
  it("draws the challenge again in the new theme", async () => {
    const ts = stubTurnstile();
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    render(() => <TurnstileWidget siteKey="0x4AAAtest" onToken={() => {}} theme={theme()} />);
    await waitFor(() => expect(ts.render).toHaveBeenCalledTimes(1));
    setTheme("light");
    await waitFor(() => expect(ts.render).toHaveBeenCalledTimes(2));
    expect(ts.render.mock.calls[1]![1].theme).toBe("light");
    expect(ts.remove).toHaveBeenCalledWith("wid-1");
  });
});
