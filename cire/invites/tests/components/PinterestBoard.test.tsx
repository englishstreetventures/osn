import { cleanup, fireEvent, render, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PinterestBoard } from "../../src/components/PinterestBoard";
import { readConsentFromDocument } from "../../src/lib/consent/cookie";
import { defaultGrants } from "../../src/lib/consent/record";
import { saveConsent, setReloadPageForTest } from "../../src/lib/consent/store";
import { resetConsentForTest, seedConsentForTest } from "../test-support/consent";

const VALID_URL = "https://www.pinterest.com.au/example/catholic-wedding-guest-moodboard/";

const LEGACY_KEY = "cire:pinterest-consent";

function captureScripts() {
  const originalAppend = document.body.appendChild.bind(document.body);
  const scripts: HTMLScriptElement[] = [];
  vi.spyOn(document.body, "appendChild").mockImplementation((node: Node) => {
    if (node instanceof HTMLScriptElement) {
      scripts.push(node);
      return node;
    }
    return originalAppend(node);
  });
  return {
    all: () => scripts,
    last: () => scripts[scripts.length - 1],
    restore: () => {
      vi.restoreAllMocks();
      document.body.appendChild = originalAppend;
    },
  };
}

function refuseThirdPartyContent() {
  seedConsentForTest({ pinterest: false });
}

function fallbackLink(container: HTMLElement): HTMLAnchorElement | undefined {
  const links = Array.from(container.querySelectorAll<HTMLAnchorElement>("a")).filter((a) =>
    (a.textContent ?? "").includes("Open on Pinterest"),
  );
  expect(links.length).toBeLessThanOrEqual(1);
  return links[0];
}

function allowThirdPartyContent(container: HTMLElement) {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.textContent === "Show it here",
  );
  if (!button) throw new Error("moodboard block's Show it here button not found");
  fireEvent.click(button);
}

function showButton(container: HTMLElement): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.textContent === "Show it here",
  );
}

describe("PinterestBoard", () => {
  let scriptHandle: ReturnType<typeof captureScripts>;

  beforeEach(() => {
    localStorage.clear();
    resetConsentForTest();
    scriptHandle = captureScripts();
  });

  afterEach(() => {
    cleanup();
    scriptHandle.restore();
    localStorage.clear();
    resetConsentForTest();
    vi.useRealTimers();
  });

  it("renders nothing for an invalid Pinterest URL", () => {
    const { container } = render(() => (
      <PinterestBoard url="https://evil.com/user/board" eventName="Catholic" />
    ));
    expect(container.querySelector("a[data-pin-do]")).toBeNull();
    expect(container.textContent ?? "").not.toContain("Open on Pinterest");
    expect(container.textContent ?? "").not.toContain("Show it here");
  });

  it("shows only the block and its link (no Show it here, no embed) for a safe-but-un-embeddable pin.it link", () => {
    const SHORT_URL = "https://pin.it/3xKp9Qd";
    const { container } = render(() => (
      <PinterestBoard url={SHORT_URL} eventName="Catholic Ceremony" />
    ));

    const link = container.querySelector<HTMLAnchorElement>('a[href="' + SHORT_URL + '"]');
    expect(link).not.toBeNull();
    expect(link!.textContent).toContain("Open on Pinterest");
    expect(link!.getAttribute("target")).toBe("_blank");
    expect(fallbackLink(container)).toBe(link);

    expect(container.querySelector("button")).toBeNull();
    expect(container.querySelector("a[data-pin-do]")).toBeNull();
    expect(scriptHandle.all()).toHaveLength(0);
  });

  it("injects nothing before the guest allows it, and offers Show it here and the link", () => {
    const { container } = render(() => (
      <PinterestBoard url={VALID_URL} eventName="Catholic Ceremony" />
    ));

    expect(container.querySelector("a[data-pin-do]")).toBeNull();
    expect(scriptHandle.all()).toHaveLength(0);
    expect(container.textContent ?? "").toContain("Show it here");
    expect(fallbackLink(container)).toBeDefined();
  });

  it("loads the embed, and holds the link back, once the guest has allowed it", () => {
    seedConsentForTest({ pinterest: true });
    const { container } = render(() => (
      <PinterestBoard url={VALID_URL} eventName="Catholic Ceremony" />
    ));

    expect(container.querySelector('a[data-pin-do="embedBoard"]')).not.toBeNull();
    expect(scriptHandle.all()).toHaveLength(1);
    expect(fallbackLink(container)).toBeUndefined();
  });

  it("shows the moodboard block, and injects nothing, once the guest switches it off", () => {
    refuseThirdPartyContent();
    const { container } = render(() => (
      <PinterestBoard url={VALID_URL} eventName="Catholic Ceremony" />
    ));

    expect(container.textContent ?? "").toContain("Pinterest");
    expect(container.textContent ?? "").toContain("Show it here");
    expect(container.querySelector("a[data-pin-do]")).toBeNull();
    expect(scriptHandle.all()).toHaveLength(0);

    expect(container.querySelector('a[href="' + VALID_URL + '"]')).not.toBeNull();
  });

  it("says what showing the board switches on, before the guest presses it", () => {
    refuseThirdPartyContent();
    const { getByRole } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    const show = getByRole("button", { name: "Show it here" });
    const note = document.getElementById(show.getAttribute("aria-describedby") ?? "");
    expect(note?.textContent).toContain("switches on Pinterest moodboards in this browser");
    expect(note?.textContent).toContain("IP address");
    expect(show.className).not.toContain("base:hover:bg-ui-accent");
  });

  it("injects pinit_main.js and renders the embed anchor when consent is restored", () => {
    refuseThirdPartyContent();
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    expect(scriptHandle.all()).toHaveLength(0);

    allowThirdPartyContent(container);

    const anchor = container.querySelector<HTMLAnchorElement>('a[data-pin-do="embedBoard"]');
    expect(anchor).not.toBeNull();
    expect(anchor!.getAttribute("href")).toBe(VALID_URL);
    expect(anchor!.getAttribute("aria-label")).toBe("Pinterest board for Catholic");

    const script = scriptHandle.last();
    expect(script).toBeDefined();
    expect(script.src).toContain("https://assets.pinterest.com/js/pinit_main.js?_=");
    expect(script.src.endsWith(anchor!.id)).toBe(true);
    expect(script.referrerPolicy).toBe("no-referrer");

    expect(fallbackLink(container)).toBeUndefined();
  });

  it("writes the granted category to the shared consent record, not a Pinterest-specific key", () => {
    refuseThirdPartyContent();
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    allowThirdPartyContent(container);

    const record = readConsentFromDocument();
    expect(record).not.toBeNull();
    expect(record!.grants.pinterest).toBe(true);
    expect(record!.grants.maps).toBe(false);
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it("shows an immediate 'Loading board…' affordance the instant consent is granted (no dead blank slot)", () => {
    seedConsentForTest({ pinterest: true });
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);

    expect(container.querySelector('a[data-pin-do="embedBoard"]')).not.toBeNull();
    const status = container.querySelector('[role="status"]');
    expect(status).not.toBeNull();
    expect(status!.textContent ?? "").toContain("Loading board");
  });

  it("clears the 'Loading board…' affordance once the embed transform is observed", async () => {
    seedConsentForTest({ pinterest: true });
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    expect(container.querySelector('[role="status"]')).not.toBeNull();

    const anchor = container.querySelector<HTMLAnchorElement>("a[data-pin-do]")!;
    anchor.removeAttribute("data-pin-do");
    anchor.setAttribute("data-pin-internal", "true");

    await waitFor(() => expect(container.querySelector('[role="status"]')).toBeNull());
  });

  it("clears the 'Loading board…' affordance when the script errors (falls back to link)", async () => {
    seedConsentForTest({ pinterest: true });
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    expect(container.querySelector('[role="status"]')).not.toBeNull();

    scriptHandle.last().dispatchEvent(new Event("error"));

    await waitFor(() => expect(container.querySelector('[role="status"]')).toBeNull());
    expect(container.querySelector("a[data-pin-do]")).toBeNull();
    expect(container.textContent ?? "").toContain("Open on Pinterest");
  });

  it("does NOT re-ask for consent after a Pinterest-side failure", async () => {
    seedConsentForTest({ pinterest: true });
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    scriptHandle.last().dispatchEvent(new Event("error"));

    await waitFor(() => expect(container.querySelector("a[data-pin-do]")).toBeNull());
    expect(showButton(container)).toBeUndefined();
    expect(readConsentFromDocument()!.grants.pinterest).toBe(true);
  });

  describe("switching it off from where it was switched on", () => {
    const stopButton = (container: HTMLElement) =>
      Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
        (b) => b.textContent === "Stop showing moodboards",
      );

    it("offers it while the board loads, once it renders, and after it fails (F21)", async () => {
      seedConsentForTest({ pinterest: true });
      const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
      expect(container.querySelector('[role="status"]')).not.toBeNull();
      expect(stopButton(container)).toBeDefined();

      scriptHandle.last().dispatchEvent(new Event("error"));
      await waitFor(() => expect(fallbackLink(container)).toBeDefined());
      expect(stopButton(container)).toBeDefined();
      cleanup();

      seedConsentForTest({ pinterest: true });
      const rendered = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
      rendered.container.querySelector("a[data-pin-do]")!.removeAttribute("data-pin-do");
      await waitFor(() => expect(rendered.container.querySelector('[role="status"]')).toBeNull());
      expect(stopButton(rendered.container)).toBeDefined();
    });

    it("is not offered while the board is off, or for a link that cannot show here (F21)", () => {
      refuseThirdPartyContent();
      const off = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
      expect(stopButton(off.container)).toBeUndefined();
      cleanup();

      seedConsentForTest({ pinterest: true });
      const linkOnly = render(() => (
        <PinterestBoard url="https://pin.it/3xKp9Qd" eventName="Catholic" />
      ));
      expect(stopButton(linkOnly.container)).toBeUndefined();
    });

    it("says what it switches off, and that the page reloads, before it is pressed", () => {
      seedConsentForTest({ pinterest: true });
      const { getByRole } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
      const stop = getByRole("button", { name: "Stop showing moodboards" });
      const note = document.getElementById(stop.getAttribute("aria-describedby") ?? "");
      expect(note?.textContent).toContain("Pinterest moodboards are on in this browser");
      expect(note?.textContent).toContain("reloads the page");
    });

    it("ignores a press for the 500ms after Show it here, and takes one from then on (F23)", () => {
      let now = 50_000;
      const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
      try {
        refuseThirdPartyContent();
        const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
        allowThirdPartyContent(container);

        now += 499;
        fireEvent.click(stopButton(container)!);
        expect(readConsentFromDocument()!.grants.pinterest).toBe(true);

        now += 1;
        fireEvent.click(stopButton(container)!);
        expect(readConsentFromDocument()!.grants.pinterest).toBe(false);
      } finally {
        clock.mockRestore();
      }
    });

    it("withdraws Pinterest moodboards and nothing else, and reloads to stop the script (F22)", () => {
      seedConsentForTest({ pinterest: true, maps: true });
      const reload = vi.fn();
      setReloadPageForTest(reload);
      const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
      expect(scriptHandle.last()).toBeDefined();

      fireEvent.click(stopButton(container)!);

      const record = readConsentFromDocument();
      expect(record!.grants.pinterest).toBe(false);
      expect(record!.grants.maps).toBe(true);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(container.querySelector("a[data-pin-do]")).toBeNull();
      expect(container.textContent ?? "").toContain("Show it here");
    });
  });

  it("wraps the fixed-width embed in an overflow-contained box so it can't pan the page sideways on mobile", () => {
    seedConsentForTest({ pinterest: true });
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);

    const anchor = container.querySelector<HTMLAnchorElement>('a[data-pin-do="embedBoard"]');
    expect(anchor).not.toBeNull();
    const scrollBox = anchor!.closest("div.overflow-x-auto");
    expect(scrollBox).not.toBeNull();
  });

  it("persists consent across visits so a later mount does not re-prompt", () => {
    refuseThirdPartyContent();
    const first = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    allowThirdPartyContent(first.container);
    expect(readConsentFromDocument()?.grants.pinterest).toBe(true);
    cleanup();
    seedConsentForTest({ pinterest: true });

    const second = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    expect(second.container.querySelector('a[data-pin-do="embedBoard"]')).not.toBeNull();
    expect(showButton(second.container)).toBeUndefined();
    expect(scriptHandle.all().length).toBeGreaterThan(0);
  });

  it("stays blocked for a guest who explicitly refused", () => {
    seedConsentForTest({ pinterest: false });
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    expect(container.querySelector("a[data-pin-do]")).toBeNull();
    expect(scriptHandle.all()).toHaveLength(0);
  });

  it("clears the legacy Pinterest-only localStorage key without turning it into a decision", () => {
    localStorage.setItem(LEGACY_KEY, "granted");
    resetConsentForTest();
    localStorage.setItem(LEGACY_KEY, "granted");

    render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);

    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    expect(readConsentFromDocument()).toBeNull();
  });

  it("allowing on one board immediately unlocks other boards on the same page", () => {
    refuseThirdPartyContent();
    const a = render(() => <PinterestBoard url={VALID_URL} eventName="Ceremony" />);
    const b = render(() => <PinterestBoard url={VALID_URL} eventName="Reception" />);
    expect(a.container.querySelector("a[data-pin-do]")).toBeNull();
    expect(b.container.querySelector("a[data-pin-do]")).toBeNull();

    allowThirdPartyContent(a.container);

    expect(a.container.querySelector('a[data-pin-do="embedBoard"]')).not.toBeNull();
    expect(b.container.querySelector('a[data-pin-do="embedBoard"]')).not.toBeNull();
    expect(showButton(b.container)).toBeUndefined();
  });

  it("never writes a consent record the guest did not actually make", () => {
    render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    expect(readConsentFromDocument()).toBeNull();
  });

  it("falls back to the link when the script errors after consent", async () => {
    seedConsentForTest({ pinterest: true });
    const { container, findByText } = render(() => (
      <PinterestBoard url={VALID_URL} eventName="Catholic" />
    ));
    const script = scriptHandle.last();
    script.dispatchEvent(new Event("error"));
    const link = await findByText(/Open on Pinterest/);
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe(VALID_URL);
    expect(container.querySelector("a[data-pin-do]")).toBeNull();
  });

  it("does NOT fall back if the anchor was transformed before the timeout elapses", async () => {
    seedConsentForTest({ pinterest: true });
    vi.useFakeTimers();
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    const anchor = container.querySelector<HTMLAnchorElement>("a[data-pin-do]")!;
    anchor.removeAttribute("data-pin-do");
    anchor.setAttribute("data-pin-internal", "true");
    await vi.advanceTimersByTimeAsync(3000);
    vi.useRealTimers();
    expect(container.querySelector("[data-pin-internal]")).not.toBeNull();
  });

  it("keeps the embed when Pinterest transforms the anchor AFTER the old 2.5s window but before the new cutoff (mobile-slow)", async () => {
    seedConsentForTest({ pinterest: true });
    vi.useFakeTimers();
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);

    const anchor = container.querySelector<HTMLAnchorElement>("a[data-pin-do]")!;
    expect(anchor).not.toBeNull();

    await vi.advanceTimersByTimeAsync(3500);
    expect(container.querySelector("a[data-pin-do]")).not.toBeNull();

    const iframe = document.createElement("iframe");
    iframe.setAttribute("data-pin-internal", "true");
    anchor.replaceWith(iframe);
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(10000);
    vi.useRealTimers();

    expect(container.querySelector("iframe[data-pin-internal]")).not.toBeNull();
    expect(fallbackLink(container)).toBeUndefined();
  });

  it("falls back to the link when no transformation is observed by the cutoff", async () => {
    seedConsentForTest({ pinterest: true });
    vi.useFakeTimers();
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    expect(container.querySelector("a[data-pin-do]")).not.toBeNull();

    await vi.advanceTimersByTimeAsync(9000);
    vi.useRealTimers();

    expect(container.querySelector("a[data-pin-do]")).toBeNull();
    const link = fallbackLink(container);
    expect(link).toBeDefined();
    expect(link!.getAttribute("href")).toBe(VALID_URL);
  });

  it("removes the injected tracker tag when the guest withdraws consent", async () => {
    seedConsentForTest({ pinterest: true });
    const clearSpy = vi.spyOn(window, "clearTimeout");
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);

    const script = scriptHandle.last();
    expect(script).toBeDefined();
    const removeSpy = vi.spyOn(script, "remove");

    saveConsent({ ...defaultGrants(), pinterest: false });
    flush();

    expect(container.querySelector("a[data-pin-do]")).toBeNull();
    expect(removeSpy).toHaveBeenCalled();
    expect(clearSpy).toHaveBeenCalled();
  });

  it("reloads the page when the guest withdraws consent after the board mounted", () => {
    seedConsentForTest({ pinterest: true });
    const reload = vi.fn();
    setReloadPageForTest(reload);
    render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    expect(scriptHandle.last()).toBeDefined();

    saveConsent({ ...defaultGrants(), pinterest: false });

    expect(reload).toHaveBeenCalledTimes(1);
  });

  describe("fallback link follows the embed", () => {
    it("shows the link, with safe attributes, when the guest has refused the embed", () => {
      refuseThirdPartyContent();
      const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
      const link = fallbackLink(container);
      expect(link).toBeDefined();
      expect(link!.getAttribute("href")).toBe(VALID_URL);
      expect(link!.getAttribute("target")).toBe("_blank");
      expect(link!.getAttribute("rel")).toBe("noopener noreferrer");
    });

    it("keeps the link hidden once the board has rendered", async () => {
      seedConsentForTest({ pinterest: true });
      vi.useFakeTimers();
      const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
      const anchor = container.querySelector<HTMLAnchorElement>("a[data-pin-do]")!;
      anchor.removeAttribute("data-pin-do");
      anchor.setAttribute("data-pin-internal", "true");
      await vi.advanceTimersByTimeAsync(0);
      expect(container.querySelector('[role="status"]')).toBeNull();
      expect(fallbackLink(container)).toBeUndefined();

      await vi.advanceTimersByTimeAsync(10000);
      expect(fallbackLink(container)).toBeUndefined();
    });

    it("shows the link when nothing renders by the cutoff", async () => {
      seedConsentForTest({ pinterest: true });
      vi.useFakeTimers();
      const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
      await vi.advanceTimersByTimeAsync(5000);
      expect(fallbackLink(container)).toBeUndefined();
      await vi.advanceTimersByTimeAsync(4000);
      expect(fallbackLink(container)).toBeDefined();
    });

    it("announces the failure where a screen reader is already listening", async () => {
      seedConsentForTest({ pinterest: true });
      const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
      scriptHandle.last().dispatchEvent(new Event("error"));
      await waitFor(() => expect(fallbackLink(container)).toBeDefined());
      const statuses = Array.from(container.querySelectorAll("[aria-live]"));
      expect(statuses.some((s) => (s.textContent ?? "").includes("could not load"))).toBe(true);
    });

    it("keeps the link hidden when the cutoff's re-check finds a rendered board", async () => {
      seedConsentForTest({ pinterest: true });
      vi.useFakeTimers();
      vi.stubGlobal(
        "MutationObserver",
        class {
          observe() {}
          disconnect() {}
        },
      );
      try {
        const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
        const anchor = container.querySelector<HTMLAnchorElement>("a[data-pin-do]")!;
        anchor.removeAttribute("data-pin-do");
        anchor.setAttribute("data-pin-internal", "true");
        await vi.advanceTimersByTimeAsync(9000);
        expect(fallbackLink(container)).toBeUndefined();
        expect(container.querySelector("a[data-pin-internal]")).not.toBeNull();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("shows the link again when the gate unmounts a rendered embed", () => {
      seedConsentForTest({ pinterest: true });
      const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
      const anchor = container.querySelector<HTMLAnchorElement>("a[data-pin-do]")!;
      anchor.removeAttribute("data-pin-do");
      expect(fallbackLink(container)).toBeUndefined();

      saveConsent({ ...defaultGrants(), pinterest: false });
      flush();

      expect(fallbackLink(container)).toBeDefined();
    });
  });

  it("clears the fallback timer when the component unmounts", async () => {
    seedConsentForTest({ pinterest: true });
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(window, "clearTimeout");
    const { unmount } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    unmount();
    expect(clearSpy).toHaveBeenCalled();
    await waitFor(() => Promise.resolve());
    vi.advanceTimersByTime(5000);
    vi.useRealTimers();
  });
});

describe("PinterestBoard (mobile / touch — embed enabled)", () => {
  let scriptHandle: ReturnType<typeof captureScripts>;
  let originalMatchMedia: typeof window.matchMedia;

  beforeEach(() => {
    localStorage.clear();
    resetConsentForTest();
    originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    scriptHandle = captureScripts();
  });

  afterEach(() => {
    cleanup();
    scriptHandle.restore();
    window.matchMedia = originalMatchMedia;
    localStorage.clear();
    resetConsentForTest();
    vi.useRealTimers();
  });

  it("offers Show it here (not just a link out) on a touch device", () => {
    refuseThirdPartyContent();
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);

    expect(container.querySelector("button")).not.toBeNull();
    expect(container.textContent ?? "").toContain("Pinterest");
    expect(scriptHandle.all()).toHaveLength(0);
    expect(fallbackLink(container)).toBeDefined();
  });

  it("injects nothing before the guest allows it on touch too", () => {
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    expect(container.querySelector("a[data-pin-do]")).toBeNull();
    expect(scriptHandle.all()).toHaveLength(0);
    expect(fallbackLink(container)).toBeDefined();
  });

  it("injects the tracker + mounts the embed anchor on consent (touch)", () => {
    refuseThirdPartyContent();
    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);
    allowThirdPartyContent(container);

    expect(container.querySelector("a[data-pin-do]")).not.toBeNull();
    expect(scriptHandle.all()).toHaveLength(1);
    expect(scriptHandle.last()!.src).toContain("assets.pinterest.com/js/pinit_main.js");
  });

  it("auto-loads the embed on touch when consent was already persisted", () => {
    seedConsentForTest({ pinterest: true });

    const { container } = render(() => <PinterestBoard url={VALID_URL} eventName="Catholic" />);

    expect(container.querySelector("a[data-pin-do]")).not.toBeNull();
    expect(scriptHandle.all()).toHaveLength(1);
  });

  it("renders nothing for an unsafe URL on touch too", () => {
    const { container } = render(() => (
      <PinterestBoard url="https://evil.com/user/board" eventName="Catholic" />
    ));
    expect(container.textContent ?? "").not.toContain("Open on Pinterest");
    expect(scriptHandle.all()).toHaveLength(0);
  });
});
