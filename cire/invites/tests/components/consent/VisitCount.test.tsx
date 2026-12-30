import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, within } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConsentBanner } from "../../../src/components/consent/ConsentBanner";
import { writeConsentToDocument } from "../../../src/lib/consent/cookie";
import { defaultGrants, makeConsentRecord } from "../../../src/lib/consent/record";
import { currentGrants, saveConsent, setReloadPageForTest } from "../../../src/lib/consent/store";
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

function rememberTab(entries: readonly (string | null)[], from?: string | null): void {
  const entry = (address: string | null) => ({
    url: address === null ? null : `${SITE}${address}`,
  });
  Reflect.set(window, "navigation", {
    entries: () => entries.map(entry),
    activation: from === undefined ? null : { from: entry(from) },
  });
}

function whileLoading(): { finish: () => void } {
  let state: DocumentReadyState = "interactive";
  Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
  return {
    finish() {
      state = "complete";
      window.dispatchEvent(new Event("load"));
    },
  };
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
    Reflect.deleteProperty(document, "readyState");
    Reflect.deleteProperty(window, "navigation");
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
    const { queryByRole } = render(() => <ConsentBanner />);
    expect(scripts()).toEqual([]);
    expect(queryByRole("button", { name: /Allow/ })).toBeNull();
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

  it("adds no second script when the guest refuses and then switches it on again", () => {
    render(() => <ConsentBanner />);
    fireEvent.click(within(document.querySelector("dialog")!).getByText("Reject all"));
    saveConsent({ ...currentGrants(), visits: true });
    flush();
    expect(scripts()).toHaveLength(1);
    expect(scripts()[0]!.hasAttribute("data-cf-beacon")).toBe(false);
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
    ["the gift list, before `thanks`", "/cire/registry?slug=ana-ben&gift=ana-1234-thanks"],
    ["the gift list, after `thanks`", "/cire/registry?slug=ana-ben&gift=thanks-ana-1234"],
    ["the gift list, before `cancelled`", "/cire/registry?slug=ana-ben&gift=ana-1234-cancelled"],
    ["the gift list, after `cancelled`", "/cire/registry?slug=ana-ben&gift=cancelled-ana-1234"],
    ["the gift list, in a second `gift`", "/cire/registry?slug=ana-ben&gift=thanks&gift=ANA-1234"],
    ["the invite by its old address, inside the path", "/ana-ben&code=ANA-1234"],
    ["the invite by its old address, encoded in the path", "/ana-ben%3Fcode=ANA-1234"],
    ["the invite by its old address, as another part", "/ana-ben/ana-1234"],
    ["any page, as the path", "/ANA-1234"],
    ["the privacy notice, as a part after it", "/privacy/ana-1234"],
    ["the privacy notice, as a part before it", "/ana-1234/privacy"],
    ["the invite, as a part before it", "/ana-1234/cire/invite?slug=ana-ben"],
    ["the gift list, as a part before it", "/ana-1234/cire/registry?slug=ana-ben"],
    ["the gift list, as a part after it", "/cire/registry/ana-1234?slug=ana-ben"],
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

  it("adds none when a code came into the address after the page was opened", () => {
    arriveAt("/ana-ben", { now: "/ana-ben?code=ANA-1234" });
    render(() => <ConsentBanner />);
    expect(scripts()).toEqual([]);
  });

  it("adds none on a page opened at an address with a sign-in in it", () => {
    arriveAt("/ana-ben");
    const opened = `${SITE.replace("://", "://ana-1234@")}/ana-ben`;
    Object.defineProperty(performance, "getEntriesByType", {
      configurable: true,
      value: () => [{ name: opened }],
    });
    render(() => <ConsentBanner />);
    expect(scripts()).toEqual([]);
  });

  it("adds none on a page opened at an address with a password and no user name", () => {
    Object.defineProperty(performance, "getEntriesByType", {
      configurable: true,
      value: () => [{ name: `${SITE.replace("://", "://:ana-1234@")}/ana-ben` }],
    });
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
    ["another site with a code after a `?`", "https://links.example.test/?code=ANA-1234"],
    ["another site with a fragment", "https://links.example.test/#ana-1234"],
    ["an address that does not parse", "not an address"],
  ])("adds none on a page reached from %s", (_from, from) => {
    arriveAt("/ana-ben", { from });
    render(() => <ConsentBanner />);
    expect(scripts()).toEqual([]);
  });

  it.each([
    [
      "two steps after a page with a code",
      ["/cire/registry?slug=ana-ben&code=ANA-1234", "/ana-ben", "/privacy"],
      undefined,
    ],
    [
      "before a page with a code, by the back button",
      ["/privacy", "/terms?code=ANA-1234"],
      undefined,
    ],
    ["after a page that keeps its address back", [null, "/privacy"], undefined],
    ["in the place of a page with a code", ["/privacy"], "/privacy?code=ANA-1234"],
    ["in the place of a page that keeps its address back", ["/privacy"], null],
  ])("adds none on a page opened %s", (_where, entries, from) => {
    arriveAt("/privacy", { from: `${SITE}/ana-ben` });
    rememberTab(entries, from);
    render(() => <ConsentBanner prompt="banner" />);
    expect(scripts()).toEqual([]);
  });

  it("counts a page whose tab has been only to public pages", () => {
    arriveAt("/privacy", { from: `${SITE}/ana-ben` });
    rememberTab(["/cire/invite?slug=ana-ben", "/ana-ben", "/privacy"], "/ana-ben");
    render(() => <ConsentBanner prompt="banner" />);
    expect(scripts()).toHaveLength(1);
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

  it("waits for the page to load, so the script never competes with the hero", () => {
    const page = whileLoading();
    render(() => <ConsentBanner />);
    expect(scripts()).toEqual([]);
    page.finish();
    expect(scripts()).toHaveLength(1);
  });

  it.each([
    [
      "the guest refused in another tab",
      () => writeConsentToDocument(makeConsentRecord(defaultGrants(), epochMilliseconds())),
    ],
    [
      "a refusal made in another tab has left only its marker",
      () => {
        document.cookie = "cire_visits_off=1; Path=/";
      },
    ],
    [
      "the guest refused in this one",
      () => fireEvent.click(within(document.querySelector("dialog")!).getByText("Reject all")),
    ],
    [
      "the address took a code",
      () => window.history.replaceState(null, "", "/ana-ben?code=ANA-1234"),
    ],
    ["the banner left the page", () => cleanup()],
  ])("adds none at the page's load when, before it, %s", (_what, change) => {
    const page = whileLoading();
    render(() => <ConsentBanner />);
    change();
    page.finish();
    expect(scripts()).toEqual([]);
  });

  it.each(["visibilitychange", "pagehide"] as const)(
    "is stopped at %s when the guest refused in another tab",
    (event) => {
      seedConsentForTest({ visits: true });
      render(() => <ConsentBanner />);
      Reflect.set(window, "__cfBeacon", { token: TOKEN });
      hide(event);
      expect(running()).toBe(true);

      writeConsentToDocument(makeConsentRecord(defaultGrants(), epochMilliseconds()));
      hide(event);
      expect(running()).toBe(false);
    },
  );

  it.each(["visibilitychange", "pagehide"] as const)(
    "is left alone at %s once the banner has left the page",
    (event) => {
      render(() => <ConsentBanner />);
      Reflect.set(window, "__cfBeacon", { token: TOKEN });
      writeConsentToDocument(makeConsentRecord(defaultGrants(), epochMilliseconds()));
      cleanup();
      hide(event);
      expect(running()).toBe(true);
    },
  );

  it("is stopped on hiding when a refusal in another tab has left only its marker", () => {
    render(() => <ConsentBanner />);
    Reflect.set(window, "__cfBeacon", { token: TOKEN });
    document.cookie = "cire_visits_off=1; Path=/";
    hide("visibilitychange");
    expect(running()).toBe(false);
  });
});
