import { cleanup, fireEvent, render, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConsentBanner } from "../../../src/components/consent/ConsentBanner";
import { writeConsentToDocument } from "../../../src/lib/consent/cookie";
import { defaultGrants, makeConsentRecord } from "../../../src/lib/consent/record";
import { setReloadPageForTest } from "../../../src/lib/consent/store";
import { resetConsentForTest, seedConsentForTest } from "../../test-support/consent";

const TOKEN = "stand-in-token";
const SCRIPT = "https://static.cloudflareinsights.com/beacon.min.js";

const scripts = () => [...document.querySelectorAll<HTMLScriptElement>("script[src]")];

const running = () => Reflect.get(window, "__cfBeacon") !== undefined;

function hide(event: "visibilitychange" | "pagehide"): void {
  if (event === "pagehide") window.dispatchEvent(new Event("pagehide"));
  else document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
}

describe("the visit count", () => {
  beforeEach(() => {
    resetConsentForTest();
    vi.stubEnv("PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN", TOKEN);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    );
  });

  afterEach(() => {
    cleanup();
    for (const script of scripts()) script.remove();
    Reflect.deleteProperty(window, "__cfBeacon");
    resetConsentForTest();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("loads Cloudflare's script once for a guest who has not answered, before they do", () => {
    render(() => <ConsentBanner />);
    expect(scripts().map((script) => script.src)).toEqual([SCRIPT]);
    const [script] = scripts();
    expect(JSON.parse(script!.getAttribute("data-cf-beacon")!)).toEqual({
      token: TOKEN,
      spa: false,
    });
    expect(script!.async).toBe(true);
    expect(script!.crossOrigin).toBe("anonymous");
    expect(script!.referrerPolicy).toBe("no-referrer");
    expect(document.querySelector("dialog")).not.toBeNull();
  });

  it("loads it on the legal pages too", () => {
    render(() => <ConsentBanner prompt="banner" />);
    expect(scripts()).toHaveLength(1);
  });

  it("keeps one script when the guest accepts", () => {
    render(() => <ConsentBanner />);
    fireEvent.click(within(document.querySelector("dialog")!).getByText("Accept all"));
    expect(scripts()).toHaveLength(1);
    expect(scripts()[0]!.hasAttribute("data-cf-beacon")).toBe(true);
  });

  it.each([
    ["switched it off", () => seedConsentForTest({ pinterest: true, visits: false })],
    ["refused everything", () => seedConsentForTest({})],
    [
      "holds a choice the site cannot read",
      () => {
        document.cookie = "cire_consent=garbage; Path=/";
      },
    ],
  ])("never loads it for a guest who %s", (_guest, seed) => {
    seed();
    render(() => <ConsentBanner />);
    expect(scripts()).toEqual([]);
  });

  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["blank", "  "],
  ])("loads nothing with the token %s, and still asks", (_name, token) => {
    vi.stubEnv("PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN", token);
    render(() => <ConsentBanner />);
    expect(scripts()).toEqual([]);
    expect(document.querySelector("dialog")).not.toBeNull();
  });

  it("is stopped by 'Reject all', and stays so in this page", () => {
    const reload = vi.fn();
    render(() => <ConsentBanner />);
    setReloadPageForTest(reload);
    Reflect.set(window, "__cfBeacon", { token: TOKEN });
    fireEvent.click(within(document.querySelector("dialog")!).getByText("Reject all"));
    expect(running()).toBe(false);
    expect(scripts()[0]!.hasAttribute("data-cf-beacon")).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it.each(["visibilitychange", "pagehide"] as const)(
    "is stopped at %s when the guest refused in another tab",
    (event) => {
      seedConsentForTest({ visits: true });
      render(() => <ConsentBanner />);
      Reflect.set(window, "__cfBeacon", { token: TOKEN });
      hide(event);
      expect(running()).toBe(true);

      writeConsentToDocument(makeConsentRecord(defaultGrants(), new Date()));
      hide(event);
      expect(running()).toBe(false);
    },
  );
});
