import { render, cleanup } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { describe, it, expect, afterEach, vi } from "vitest";

import {
  TurnstileWidget,
  turnstileEnabled,
  turnstileSiteKey,
} from "../../src/components/TurnstileWidget";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  document.getElementById("cf-turnstile-script")?.remove();
});

describe("turnstileEnabled / turnstileSiteKey", () => {
  it("is disabled when the env var is unset", () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "");
    expect(turnstileSiteKey()).toBeUndefined();
    expect(turnstileEnabled()).toBe(false);
  });

  it("is enabled when a sitekey is configured", () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
    expect(turnstileSiteKey()).toBe("0x4AAAtest");
    expect(turnstileEnabled()).toBe(true);
  });
});

describe("TurnstileWidget render", () => {
  it("renders nothing + injects no script when unconfigured", () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "");
    const onToken = vi.fn();
    const { container } = render(() => <TurnstileWidget onToken={onToken} />);
    expect(container.querySelector("div")).toBeNull();
    expect(document.getElementById("cf-turnstile-script")).toBeNull();
    expect(onToken).not.toHaveBeenCalled();
  });

  it("fails closed when render() throws: hint shown, onToken(null)", async () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
    (globalThis as { turnstile?: unknown }).turnstile = {
      render: () => {
        throw new Error("render boom");
      },
      remove: () => {},
      reset: () => {},
    };
    try {
      const onToken = vi.fn();
      const { findByRole } = render(() => <TurnstileWidget onToken={onToken} />);
      const alert = await findByRole("alert");
      expect(alert.textContent).toContain("verification challenge");
      expect(onToken).toHaveBeenCalledWith(null);
    } finally {
      delete (globalThis as { turnstile?: unknown }).turnstile;
    }
  });
});

describe("TurnstileWidget script that never starts", () => {
  it("shows the hint and gives no token once ten seconds have passed", async () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
    vi.useFakeTimers();
    vi.resetModules();
    try {
      const fresh = await import("../../src/components/TurnstileWidget");
      const onToken = vi.fn();
      const { queryByRole } = render(() => <fresh.TurnstileWidget onToken={onToken} />);
      document.getElementById("cf-turnstile-script")!.dispatchEvent(new Event("load"));
      await vi.advanceTimersByTimeAsync(9_900);
      expect(queryByRole("alert")).toBeNull();
      expect(onToken).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(300);
      flush();
      expect(queryByRole("alert")?.textContent).toContain("verification challenge");
      expect(onToken).toHaveBeenCalledWith(null);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("TurnstileWidget theme", () => {
  type Opts = {
    theme?: string;
    callback?: (token: string) => void;
    "expired-callback"?: () => void;
    "timeout-callback"?: () => void;
    "error-callback"?: () => void;
  };

  function fakeTurnstile() {
    const draws: Opts[] = [];
    const frames = new Map<string, HTMLElement>();
    const api = {
      render: vi.fn((el: HTMLElement, opts: Opts) => {
        draws.push(opts);
        const id = `w${draws.length}`;
        const frame = document.createElement("button");
        el.appendChild(frame);
        frames.set(id, frame);
        return id;
      }),
      remove: vi.fn((id: string) => frames.get(id)?.remove()),
      reset: vi.fn(),
    };
    (globalThis as { turnstile?: unknown }).turnstile = api;
    return { api, draws, last: () => draws[draws.length - 1]! };
  }

  afterEach(() => {
    delete (globalThis as { turnstile?: unknown }).turnstile;
  });

  async function settle() {
    await Promise.resolve();
    await Promise.resolve();
  }

  it("draws in the theme it is given, and follows the device without one", async () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
    const { draws } = fakeTurnstile();
    render(() => <TurnstileWidget onToken={() => {}} theme="dark" />);
    render(() => <TurnstileWidget onToken={() => {}} />);
    await settle();
    expect(draws.map((d) => d.theme)).toEqual(["dark", "auto"]);
  });

  it("draws an unsolved challenge again when the theme changes", async () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
    const { api, draws } = fakeTurnstile();
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    const onToken = vi.fn();
    render(() => <TurnstileWidget onToken={onToken} theme={theme()} />);
    await settle();
    expect(draws.map((d) => d.theme)).toEqual(["dark"]);

    setTheme("light");
    await settle();
    expect(api.remove).toHaveBeenCalledWith("w1");
    expect(draws.map((d) => d.theme)).toEqual(["dark", "light"]);
    expect(onToken).toHaveBeenLastCalledWith(null);
  });

  it("keeps a solved challenge and its token when the theme changes", async () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
    const { api, draws, last } = fakeTurnstile();
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    const onToken = vi.fn();
    render(() => <TurnstileWidget onToken={onToken} theme={theme()} />);
    await settle();
    last().callback?.("tok");

    setTheme("light");
    await settle();
    expect(api.remove).not.toHaveBeenCalled();
    expect(draws).toHaveLength(1);
    expect(onToken).toHaveBeenLastCalledWith("tok");
  });

  it.each(["expired-callback", "timeout-callback", "error-callback"] as const)(
    "drops the token on %s and draws again on the next theme",
    async (event) => {
      vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
      const { draws, last } = fakeTurnstile();
      const [theme, setTheme] = createSignal<"light" | "dark">("dark");
      const onToken = vi.fn();
      render(() => <TurnstileWidget onToken={onToken} theme={theme()} />);
      await settle();
      last().callback?.("tok");
      last()[event]?.();
      expect(onToken).toHaveBeenLastCalledWith(null);

      setTheme("light");
      await settle();
      expect(draws.map((d) => d.theme)).toEqual(["dark", "light"]);
    },
  );

  it("clears a failed challenge's hint when a new theme draws it again", async () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
    const { last } = fakeTurnstile();
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    const { queryByRole } = render(() => <TurnstileWidget onToken={() => {}} theme={theme()} />);
    await settle();
    last()["error-callback"]?.();
    flush();
    expect(queryByRole("alert")).not.toBeNull();

    setTheme("light");
    await settle();
    expect(queryByRole("alert")).toBeNull();
  });

  it("draws again after the parent resets a solved challenge", async () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
    const { draws, last } = fakeTurnstile();
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    let handle: { reset: () => void } | undefined;
    render(() => (
      <TurnstileWidget onToken={() => {}} theme={theme()} controls={(h) => (handle = h)} />
    ));
    await settle();
    last().callback?.("tok");
    handle?.reset();

    setTheme("light");
    await settle();
    expect(draws.map((d) => d.theme)).toEqual(["dark", "light"]);
  });

  it("draws once, in the newest theme, when the theme changes before the first draw lands", async () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
    const { api, draws } = fakeTurnstile();
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    render(() => <TurnstileWidget onToken={() => {}} theme={theme()} />);
    setTheme("light");
    await settle();
    expect(draws.map((d) => d.theme)).toEqual(["light"]);
    expect(api.remove).not.toHaveBeenCalled();
  });

  it("keeps focus in the challenge's place while a new theme replaces the frame", async () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
    const { api } = fakeTurnstile();
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    render(() => <TurnstileWidget onToken={() => {}} theme={theme()} />);
    await settle();
    const container = api.render.mock.calls[0]![0];
    (container.firstElementChild as HTMLElement).focus();

    setTheme("light");
    await settle();
    expect(document.activeElement).toBe(container);
    expect(container.getAttribute("role")).toBe("group");
    expect(document.getElementById(container.getAttribute("aria-labelledby")!)?.textContent).toBe(
      "Human verification challenge",
    );
  });

  it("leaves focus alone when it is elsewhere on the page", async () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
    fakeTurnstile();
    const [theme, setTheme] = createSignal<"light" | "dark">("dark");
    const { getByRole } = render(() => (
      <>
        <input aria-label="Invitation code" />
        <TurnstileWidget onToken={() => {}} theme={theme()} />
      </>
    ));
    await settle();
    const input = getByRole("textbox");
    input.focus();

    setTheme("light");
    await settle();
    expect(document.activeElement).toBe(input);
  });

  it("removes the challenge when the form goes", async () => {
    vi.stubEnv("PUBLIC_TURNSTILE_SITEKEY", "0x4AAAtest");
    const { api } = fakeTurnstile();
    const { unmount } = render(() => <TurnstileWidget onToken={() => {}} />);
    await settle();
    unmount();
    expect(api.remove).toHaveBeenCalledWith("w1");
  });
});
