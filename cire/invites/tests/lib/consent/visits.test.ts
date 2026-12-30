import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import type { APIContext, APIRoute } from "astro";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CONSENT_COOKIE_NAME,
  PREFIXED_CONSENT_COOKIE_NAME,
  PREFIXED_VISITS_OFF_COOKIE_NAME,
  readConsentFromDocument,
  VISITS_OFF_COOKIE_NAME,
  VISITS_OFF_PATH,
  writeConsentToDocument,
} from "../../../src/lib/consent/cookie";
import {
  allGrants,
  CONSENT_POLICY_VERSION,
  CONSENT_RECORD_VERSION,
  type ConsentGrants,
  defaultGrants,
  encodeConsentRecord,
  makeConsentRecord,
} from "../../../src/lib/consent/record";
import {
  acceptAllConsent,
  consentRecord,
  currentGrants,
  grantCategory,
  hydrateConsent,
  isCategoryGranted,
  needsConsentDecision,
  noteGatedContentLoaded,
  refreshConsentFromDocument,
  rejectAllConsent,
  resetConsentStoreForTest,
  saveConsent,
  saveShownConsent,
  setReloadPageForTest,
  withdrawCategory,
} from "../../../src/lib/consent/store";
import { resetConsentForTest, seedConsentForTest } from "../../test-support/consent";
import { onSecureOriginWithJar } from "../../test-support/secure-origin";

const ROUTES = import.meta.glob<Record<string, APIRoute>>("../../../src/pages/**/*.ts");

const fetchSpy = vi.fn<typeof fetch>();

function stored(overrides: Record<string, unknown>, grants: Record<string, unknown>): string {
  return encodeURIComponent(
    JSON.stringify({
      v: CONSENT_RECORD_VERSION,
      policy: CONSENT_POLICY_VERSION,
      decidedAt: epochMillisecondsToIso(epochMilliseconds()),
      grants,
      ...overrides,
    }),
  );
}

function hold(value: string): void {
  document.cookie = `${CONSENT_COOKIE_NAME}=${value}; Path=/`;
}

function forgetRecord(): void {
  document.cookie = `${CONSENT_COOKIE_NAME}=; Path=/; Max-Age=0`;
}

function markOff(): void {
  document.cookie = `${VISITS_OFF_COOKIE_NAME}=1; Path=/`;
}

const markerSent = () =>
  fetchSpy.mock.calls.filter(([input]) => String(input) === VISITS_OFF_PATH).length;

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  resetConsentForTest();
  fetchSpy.mockReset();
  fetchSpy.mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  resetConsentForTest();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("counting visits, by what the browser holds", () => {
  it("is on for a guest who was never asked, and asks", () => {
    hydrateConsent();
    expect(isCategoryGranted("visits")).toBe(true);
    expect(isCategoryGranted("pinterest")).toBe(false);
    expect(isCategoryGranted("maps")).toBe(false);
    expect(needsConsentDecision()).toBe(true);
    expect(markerSent()).toBe(0);
  });

  it("is off until the cookie has been read", () => {
    expect(isCategoryGranted("visits")).toBe(false);
  });

  const all = { necessary: true, pinterest: true, maps: true };
  const none = { necessary: true, pinterest: false, maps: false };

  it.each([
    { holds: "a yes", grants: { ...none, visits: true }, on: true, marked: 0 },
    { holds: "a no", grants: { ...all, visits: false }, on: false, marked: 1 },
    { holds: "a value that is not a boolean", grants: { ...all, visits: 1 }, on: false, marked: 0 },
    { holds: "everything refused, counting not named", grants: none, on: false, marked: 1 },
    {
      holds: "the map allowed, counting not named",
      grants: { ...none, maps: true },
      on: false,
      marked: 0,
    },
    { holds: "both allowed, counting not named", grants: all, on: false, marked: 0 },
    { holds: "an old `analytics` yes", grants: { ...all, analytics: true }, on: false, marked: 0 },
    { holds: "an old `analytics` no", grants: { ...all, analytics: false }, on: false, marked: 0 },
  ])("reads a current record with $holds as decided", ({ grants, on, marked }) => {
    hold(stored({}, grants));
    hydrateConsent();
    expect(isCategoryGranted("visits")).toBe(on);
    expect(currentGrants().visits).toBe(on);
    expect(needsConsentDecision()).toBe(false);
    expect(markerSent()).toBe(marked);
  });

  it.each([
    {
      holds: "a refusal under another policy",
      value: stored({ policy: "2026-07-29" }, { necessary: true, embeds: false }),
      marked: 1,
    },
    {
      holds: "a yes under another policy",
      value: stored({ policy: "2026-07-29" }, { necessary: true, embeds: true }),
      marked: 0,
    },
    {
      holds: "another structure version",
      value: stored({ v: CONSENT_RECORD_VERSION + 1 }, { visits: true }),
      marked: 0,
    },
    {
      holds: "an unreadable date",
      value: stored({ decidedAt: "never" }, { visits: true }),
      marked: 0,
    },
    { holds: "a value that does not parse", value: "garbage", marked: 0 },
    { holds: "an empty value", value: "", marked: 0 },
  ])("is off, and asks again, for $holds", ({ value, marked }) => {
    hold(value);
    hydrateConsent();
    expect(isCategoryGranted("visits")).toBe(false);
    expect(currentGrants().visits).toBe(false);
    expect(needsConsentDecision()).toBe(true);
    expect(markerSent()).toBe(marked);
  });

  it.each([
    {
      holds: "a refusal under another policy",
      value: stored({ policy: "2026-07-29" }, { necessary: true, embeds: false }),
      marked: 1,
    },
    {
      holds: "a yes under another policy",
      value: stored({ policy: "2026-07-29" }, { necessary: true, embeds: true }),
      marked: 0,
    },
    {
      holds: "another structure version",
      value: stored({ v: CONSENT_RECORD_VERSION + 1 }, { visits: true }),
      marked: 0,
    },
    {
      holds: "an unreadable date",
      value: stored({ decidedAt: "never" }, { visits: true }),
      marked: 0,
    },
    { holds: "a value that does not parse", value: "garbage", marked: 0 },
    { holds: "an empty value", value: "", marked: 0 },
  ])("is off, and asks again, on https for $holds", ({ value, marked }) => {
    onSecureOriginWithJar(`${PREFIXED_CONSENT_COOKIE_NAME}=${value}`, () => {
      hydrateConsent();
      expect(isCategoryGranted("visits")).toBe(false);
      expect(currentGrants().visits).toBe(false);
      expect(needsConsentDecision()).toBe(true);
      expect(markerSent()).toBe(marked);
    });
  });

  it.each([
    { holds: "no grants", grants: undefined },
    { holds: "a word for its grants", grants: "all" },
    { holds: "a number for its grants", grants: 1 },
  ])("is off, and keeps no refusal, for a current record with $holds", ({ grants }) => {
    hold(stored({ grants }, {}));
    hydrateConsent();
    expect(isCategoryGranted("visits")).toBe(false);
    expect(currentGrants()).toEqual(defaultGrants());
    expect(markerSent()).toBe(0);
  });

  it("is on, and asks, for a guest who holds only the moodboard's old `localStorage` answer", () => {
    localStorage.setItem("cire:pinterest-consent", "granted");
    hydrateConsent();
    expect(isCategoryGranted("visits")).toBe(true);
    expect(isCategoryGranted("pinterest")).toBe(false);
    expect(needsConsentDecision()).toBe(true);
    expect(markerSent()).toBe(0);
  });

  it("is off, and asks again, when only the off marker is left", () => {
    markOff();
    hydrateConsent();
    expect(isCategoryGranted("visits")).toBe(false);
    expect(needsConsentDecision()).toBe(true);
    expect(markerSent()).toBe(0);
  });

  it("is off when the browser keeps no cookies, until the guest answers", () => {
    vi.spyOn(navigator, "cookieEnabled", "get").mockReturnValue(false);
    hydrateConsent();
    expect(isCategoryGranted("visits")).toBe(false);
    acceptAllConsent();
    expect(isCategoryGranted("visits")).toBe(true);
  });

  it("is off on https when only a bare cookie is there, whatever it says", () => {
    const planted = encodeConsentRecord(makeConsentRecord(allGrants(), epochMilliseconds()));
    onSecureOriginWithJar(`${CONSENT_COOKIE_NAME}=${planted}`, () => {
      hydrateConsent();
      expect(isCategoryGranted("visits")).toBe(false);
      expect(isCategoryGranted("maps")).toBe(false);
      expect(needsConsentDecision()).toBe(true);
    });
  });

  it("ignores a bare marker on https, which a sibling origin could plant", () => {
    onSecureOriginWithJar(`${VISITS_OFF_COOKIE_NAME}=1`, () => {
      hydrateConsent();
      expect(isCategoryGranted("visits")).toBe(true);
    });
  });
});

describe("keeping a refusal", () => {
  it("asks the server for the marker, in a request that outlives the page", () => {
    hydrateConsent();
    rejectAllConsent();
    expect(fetchSpy).toHaveBeenCalledExactlyOnceWith(VISITS_OFF_PATH, {
      method: "POST",
      keepalive: true,
    });
  });

  it("asks at an address whose route answers with the marker", async () => {
    hydrateConsent();
    rejectAllConsent();
    const [path, init] = fetchSpy.mock.calls[0]!;
    const url = new URL(String(path), window.location.origin);
    const route = await ROUTES[`../../../src/pages${url.pathname}.ts`]?.();
    const answer = await route?.[init!.method!]?.({ url } as APIContext);
    expect(answer?.headers.getSetCookie().join()).toContain(`${VISITS_OFF_COOKIE_NAME}=1`);
  });

  it("asks for no marker on a yes", () => {
    hydrateConsent();
    acceptAllConsent();
    expect(markerSent()).toBe(0);
    expect(readConsentFromDocument()!.grants.visits).toBe(true);
  });

  it("still refuses when the request fails, and asks again on the next page", async () => {
    fetchSpy.mockRejectedValue(new TypeError("offline"));
    hydrateConsent();
    rejectAllConsent();
    await settle();
    expect(isCategoryGranted("visits")).toBe(false);

    const kept = document.cookie;
    resetConsentForTest();
    document.cookie = `${kept}; Path=/`;
    hydrateConsent();
    expect(markerSent()).toBe(2);
    expect(isCategoryGranted("visits")).toBe(false);
  });

  it("does not ask again once the marker is there", () => {
    seedConsentForTest({ visits: false });
    markOff();
    hydrateConsent();
    expect(markerSent()).toBe(0);
  });

  it("holds after the record has lapsed", () => {
    hydrateConsent();
    rejectAllConsent();
    markOff();
    const marker = `${VISITS_OFF_COOKIE_NAME}=1; Path=/`;
    resetConsentForTest();
    document.cookie = marker;
    hydrateConsent();
    expect(isCategoryGranted("visits")).toBe(false);
  });

  it.each([
    ["beside the refusal, once that has lapsed", () => seedConsentForTest({ visits: false })],
    ["on its own", () => {}],
  ])("holds on the page after one that found the marker %s", (_where, seed) => {
    seed();
    markOff();
    hydrateConsent();

    forgetRecord();
    resetConsentStoreForTest();
    hydrateConsent();
    expect(isCategoryGranted("visits")).toBe(false);
  });

  it("lets a newer yes stand when the marker of an older refusal lands late", () => {
    hydrateConsent();
    rejectAllConsent();
    saveConsent({ ...currentGrants(), visits: true });
    markOff();
    refreshConsentFromDocument();
    expect(isCategoryGranted("visits")).toBe(true);
    expect(document.cookie).not.toContain(VISITS_OFF_COOKIE_NAME);
  });

  it("takes the marker away on a yes, with the attributes a browser asks for", () => {
    onSecureOriginWithJar(`${PREFIXED_VISITS_OFF_COOKIE_NAME}=1`, (jar) => {
      hydrateConsent();
      expect(isCategoryGranted("visits")).toBe(false);
      acceptAllConsent();
      expect(jar()).not.toContain(PREFIXED_VISITS_OFF_COOKIE_NAME);
      expect(jar()).toContain(PREFIXED_CONSENT_COOKIE_NAME);
      expect(isCategoryGranted("visits")).toBe(true);
    });
  });
});

describe("a stale tab", () => {
  const refusedElsewhere = (grants: Partial<ConsentGrants>) =>
    writeConsentToDocument(
      makeConsentRecord({ ...defaultGrants(), ...grants }, epochMilliseconds()),
    );

  it("does not write a yes over a refusal when it shows the moodboard", () => {
    seedConsentForTest({ visits: true });
    hydrateConsent();
    refusedElsewhere({ maps: true });
    grantCategory("pinterest");
    expect(readConsentFromDocument()!.grants).toEqual({
      necessary: true,
      pinterest: true,
      maps: true,
      visits: false,
    });
    expect(isCategoryGranted("visits")).toBe(false);
  });

  it("does not write a yes over a refusal when it stops the moodboard", () => {
    seedConsentForTest({ pinterest: true, visits: true });
    hydrateConsent();
    refusedElsewhere({ pinterest: true });
    withdrawCategory("pinterest");
    expect(readConsentFromDocument()!.grants.visits).toBe(false);
  });

  it("saves an untouched switch on only where the stored choice is on too", () => {
    seedConsentForTest({ visits: true });
    hydrateConsent();
    refusedElsewhere({});
    saveShownConsent({ necessary: true, pinterest: false, maps: true, visits: true }, ["maps"]);
    expect(readConsentFromDocument()!.grants).toEqual({
      necessary: true,
      pinterest: false,
      maps: true,
      visits: false,
    });
  });

  it.each([
    ["saves the sheet untouched", () => saveShownConsent(currentGrants(), [])],
    ["shows the map", () => grantCategory("maps")],
  ])("writes no yes over a refusal that left only its marker when it %s", (_what, act) => {
    hydrateConsent();
    markOff();
    act();
    expect(readConsentFromDocument()!.grants.visits).toBe(false);
  });

  it("saves an untouched switch off where the sheet showed it off", () => {
    seedConsentForTest({});
    hydrateConsent();
    refusedElsewhere({ visits: true });
    saveShownConsent({ necessary: true, pinterest: false, maps: true, visits: false }, ["maps"]);
    expect(readConsentFromDocument()!.grants.visits).toBe(false);
  });

  it("saves a touched switch as the guest left it", () => {
    seedConsentForTest({ visits: false });
    hydrateConsent();
    saveShownConsent({ ...defaultGrants(), visits: true }, ["visits"]);
    expect(readConsentFromDocument()!.grants.visits).toBe(true);
  });

  it("keeps the default on when an undecided guest saves the sheet untouched", () => {
    hydrateConsent();
    saveShownConsent(currentGrants(), []);
    expect(readConsentFromDocument()!.grants.visits).toBe(true);
  });
});

describe("switching counting off with the script in the page", () => {
  const reload = vi.fn();

  function running(): HTMLScriptElement {
    const script = document.createElement("script");
    script.setAttribute("data-cf-beacon", "{}");
    script.src = "https://static.cloudflareinsights.com/beacon.min.js";
    document.head.append(script);
    Reflect.set(window, "__cfBeacon", { token: "t" });
    noteGatedContentLoaded("visits", "cloudflare-web-analytics");
    return script;
  }

  const sending = () => Reflect.get(window, "__cfBeacon") !== undefined;

  beforeEach(() => {
    reload.mockReset();
  });

  afterEach(() => {
    for (const script of document.querySelectorAll("script[src]")) script.remove();
    Reflect.deleteProperty(window, "__cfBeacon");
  });

  it("stops the script on a first refusal, without a reload", () => {
    hydrateConsent();
    const script = running();
    setReloadPageForTest(reload);
    rejectAllConsent();
    expect(sending()).toBe(false);
    expect(script.hasAttribute("data-cf-beacon")).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("stops the script before it reloads for a withdrawn yes", () => {
    seedConsentForTest({ visits: true });
    hydrateConsent();
    running();
    reload.mockImplementation(() => expect(sending()).toBe(false));
    setReloadPageForTest(reload);
    withdrawCategory("visits");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sending()).toBe(false);
  });

  it("stops it when a page comes back after a refusal elsewhere, and does not reload a first answer", () => {
    hydrateConsent();
    running();
    setReloadPageForTest(reload);
    writeConsentToDocument(makeConsentRecord(defaultGrants(), epochMilliseconds()));
    refreshConsentFromDocument();
    expect(sending()).toBe(false);
    expect(isCategoryGranted("visits")).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("goes on when a page comes back and the guest's yes still stands", () => {
    seedConsentForTest({ visits: true });
    hydrateConsent();
    const script = running();
    refreshConsentFromDocument();
    expect(sending()).toBe(true);
    expect(script.hasAttribute("data-cf-beacon")).toBe(true);
  });

  it("stops it, and asks again, when a page comes back and its decision has gone", () => {
    seedConsentForTest({ visits: true });
    hydrateConsent();
    running();
    setReloadPageForTest(reload);
    forgetRecord();
    refreshConsentFromDocument();
    expect(consentRecord()).toBeNull();
    expect(isCategoryGranted("visits")).toBe(false);
    expect(needsConsentDecision()).toBe(true);
    expect(sending()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("leaves it alone when another switch goes off", () => {
    seedConsentForTest({ maps: true, visits: true });
    hydrateConsent();
    running();
    setReloadPageForTest(reload);
    withdrawCategory("maps");
    expect(sending()).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });
});
