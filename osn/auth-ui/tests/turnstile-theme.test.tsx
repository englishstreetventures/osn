// @vitest-environment happy-dom
import { render, cleanup, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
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
  const draw = vi.fn((_el: HTMLElement, _opts: RenderOptions) => `wid-${draw.mock.calls.length}`);
  const remove = vi.fn();
  const reset = vi.fn();
  (globalThis as unknown as { turnstile?: unknown }).turnstile = {
    render: draw,
    remove,
    reset,
  };
  return { render: draw, remove, reset };
}

afterEach(() => {
  vi.restoreAllMocks();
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
  it("keeps a solved challenge as it is", async () => {
    const ts = stubTurnstile();
    ts.render.mockImplementation((_el, opts) => {
      (opts as { callback?: (t: string) => void }).callback?.("tok");
      return "wid-1";
    });
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    const onToken = vi.fn();
    render(() => <TurnstileWidget siteKey="0x4AAAtest" onToken={onToken} theme={theme()} />);
    await waitFor(() => expect(onToken).toHaveBeenCalledWith("tok"));
    setTheme("light");
    flush();
    await new Promise((r) => setTimeout(r, 20));
    expect(ts.render).toHaveBeenCalledTimes(1);
    expect(ts.remove).not.toHaveBeenCalled();
    expect(onToken).not.toHaveBeenCalledWith(null);
  });

  it("draws an unsolved challenge again in the new theme and rebinds reset", async () => {
    const ts = stubTurnstile();
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    let controls: { reset: () => void } | undefined;
    render(() => (
      <TurnstileWidget
        siteKey="0x4AAAtest"
        onToken={() => {}}
        onReady={(c) => (controls = c)}
        theme={theme()}
      />
    ));
    await waitFor(() => expect(ts.render).toHaveBeenCalledTimes(1));
    setTheme("light");
    flush();
    await waitFor(() => expect(ts.render).toHaveBeenCalledTimes(2));
    expect(ts.render.mock.calls[1]![1].theme).toBe("light");
    expect(ts.remove).toHaveBeenCalledWith("wid-1");
    controls!.reset();
    expect(ts.reset).toHaveBeenCalledWith("wid-2");
  });

  it("keeps focus on the challenge's group when it was inside the frame", async () => {
    const ts = stubTurnstile();
    ts.render.mockImplementation((el) => {
      const frame = document.createElement("button");
      el.appendChild(frame);
      if (ts.render.mock.calls.length === 1) frame.focus();
      return "wid";
    });
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    const { container } = render(() => (
      <TurnstileWidget siteKey="0x4AAAtest" onToken={() => {}} theme={theme()} />
    ));
    await waitFor(() => expect(ts.render).toHaveBeenCalledTimes(1));
    ts.remove.mockImplementation(() => container.querySelector("button")?.remove());
    const group = container.querySelector('[role="group"]') as HTMLElement;
    setTheme("light");
    flush();
    await waitFor(() => expect(ts.render).toHaveBeenCalledTimes(2));
    expect(document.activeElement).toBe(group);
  });

  it("draws once, in the new theme, when the theme changes while the script loads", async () => {
    delete (globalThis as unknown as { turnstile?: unknown }).turnstile;
    const held: HTMLScriptElement[] = [];
    const append = document.head.appendChild.bind(document.head);
    vi.spyOn(document.head, "appendChild").mockImplementation(<T extends Node>(node: T): T => {
      if (node instanceof HTMLScriptElement) {
        held.push(node);
        return node;
      }
      return append(node);
    });
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    render(() => <TurnstileWidget siteKey="0x4AAAtest" onToken={() => {}} theme={theme()} />);
    setTheme("light");
    flush();
    const ts = stubTurnstile();
    for (const script of held) script.dispatchEvent(new Event("load"));
    flush();
    await waitFor(() => expect(ts.render).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(ts.render).toHaveBeenCalledTimes(1);
    expect(ts.render.mock.calls[0]![1].theme).toBe("light");
  });
});

describe("TurnstileWidget: a theme change after a failed load", () => {
  it("clears the failure line once the new draw succeeds", async () => {
    delete (globalThis as unknown as { turnstile?: unknown }).turnstile;
    const held: HTMLScriptElement[] = [];
    const append = document.head.appendChild.bind(document.head);
    vi.spyOn(document.head, "appendChild").mockImplementation(<T extends Node>(node: T): T => {
      if (node instanceof HTMLScriptElement) {
        held.push(node);
        return node;
      }
      return append(node);
    });
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    render(() => <TurnstileWidget siteKey="0x4AAAtest" onToken={() => {}} theme={theme()} />);
    held[0]!.dispatchEvent(new Event("error"));
    flush();
    await screen.findByText(/Couldn't load the verification challenge/);
    setTheme("light");
    flush();
    const ts = stubTurnstile();
    for (const script of held.slice(1)) script.dispatchEvent(new Event("load"));
    flush();
    await waitFor(() => expect(ts.render).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByText(/Couldn't load the verification challenge/)).toBeNull(),
    );
  });
});
