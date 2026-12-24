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

const SITE = window.location.origin;

function arriveAt(address: string, options: { now?: string; from?: string } = {}): void {
  Object.defineProperty(performance, "getEntriesByType", {
    configurable: true,
    value: (type: string) => (type === "navigation" ? [{ name: `${SITE}${address}` }] : []),
  });
  Object.defineProperty(document, "referrer", { configurable: true, value: options.from ?? "" });
  window.history.replaceState(null, "", options.now ?? address);
}

describe("the visit count", () => {
  beforeEach(() => {
    resetConsentForTest();
    arriveAt("/ana-ben");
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
    Reflect.deleteProperty(performance, "getEntriesByType");
    Reflect.deleteProperty(document, "referrer");
    window.history.replaceState(null, "", "/");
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

  it.each([
    ["the invite", "/cire/invite?slug=ana-ben&code=ANA-1234"],
    ["the invite by its old address", "/ana-ben?code=ANA-1234"],
    ["the gift list", "/cire/registry?slug=ana-ben&code=ANA-1234"],
    ["the privacy notice", "/privacy?code=ANA-1234"],
    ["the terms", "/terms?code=ANA-1234"],
    ["the not-found page", "/nothing-here?code=ANA-1234"],
    ["any page, in capitals", "/cire/invite?slug=ana-ben&CODE=ANA-1234"],
    ["any page, after a hash", "/cire/invite?slug=ana-ben#code=ANA-1234"],
    ["any page, with its question mark encoded", "/cire/invite%3Fslug=ana-ben&code=ANA-1234"],
    ["any page, under a name nobody listed", "/cire/invite?slug=ana-ben&token=abc"],
    ["the invite, inside the wedding's name", "/cire/invite?slug=ana-ben%26code=ANA-1234"],
    ["the invite, inside the name after a `?`", "/cire/invite?slug=ana-ben%3Fcode=ANA-1234"],
    ["the invite, in a second `slug`", "/cire/invite?slug=ana-ben&slug=ana-1234"],
    ["the invite, as the wedding's name", "/cire/invite?slug=ANA-1234"],
    ["the gift list, inside `gift`", "/cire/registry?slug=ana-ben&gift=ANA-1234"],
    ["the gift list, in a second `gift`", "/cire/registry?slug=ana-ben&gift=thanks&gift=ANA-1234"],
    ["the invite by its old address, inside the path", "/ana-ben&code=ANA-1234"],
    ["the invite by its old address, encoded in the path", "/ana-ben%3Fcode=ANA-1234"],
    ["the invite by its old address, as another part", "/ana-ben/ana-1234"],
    ["any page, as the path", "/ANA-1234"],
    ["any page, as the fragment", "/ana-ben#ana-1234"],
    ["any page, under a name every object has", "/cire/invite?constructor=ana-1234"],
  ])("adds no script on %s opened with a code in its address", (_page, address) => {
    arriveAt(address);
    render(() => <ConsentBanner />);
    expect(scripts()).toEqual([]);
  });

  it("adds none after the code has left the address: the browser still tells scripts what it was", () => {
    arriveAt("/cire/invite?slug=ana-ben&code=ANA-1234", { now: "/cire/invite?slug=ana-ben" });
    render(() => <ConsentBanner />);
    expect(scripts()).toEqual([]);
  });

  it("adds none on a page reached from an address with a code", () => {
    arriveAt("/privacy", { from: `${SITE}/cire/invite?slug=ana-ben&code=ANA-1234` });
    render(() => <ConsentBanner prompt="banner" />);
    expect(scripts()).toEqual([]);
  });

  it.each([
    ["a page of this site in its path", `${SITE}/ana-ben%3Fcode=ANA-1234`],
    [
      "a page of this site inside the wedding's name",
      `${SITE}/cire/invite?slug=ana-ben%26code=ANA-1234`,
    ],
    [
      "another site that sends whole addresses",
      "https://links.example.test/go?to=ana-ben&code=ANA-1234",
    ],
    ["another site with a path", "https://links.example.test/ana-1234"],
  ])("adds none on a page reached from %s", (_from, from) => {
    arriveAt("/ana-ben", { from });
    render(() => <ConsentBanner />);
    expect(scripts()).toEqual([]);
  });

  it("adds none where the browser does not say how the page was opened", () => {
    Object.defineProperty(performance, "getEntriesByType", { configurable: true, value: () => [] });
    render(() => <ConsentBanner />);
    expect(scripts()).toEqual([]);
  });

  it("adds none on a page whose address nobody vouches for", () => {
    render(() => <ConsentBanner countVisits={false} />);
    expect(scripts()).toEqual([]);
    expect(document.querySelector("dialog")).not.toBeNull();
  });

  it.each([
    ["an invite", "/cire/invite?slug=ana-ben", ""],
    ["an invite by its old address", "/ana-ben", "https://www.example.com/"],
    ["a gift list", "/cire/registry?slug=ana-ben", `${SITE}/cire/invite?slug=ana-ben`],
    ["the gift list after a payment", "/cire/registry?slug=ana-ben&gift=thanks", ""],
    ["a notice", "/privacy/", `${SITE}/ana-ben`],
  ])("counts %s", (_page, address, from) => {
    arriveAt(address, { from });
    render(() => <ConsentBanner />);
    expect(scripts()).toHaveLength(1);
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
