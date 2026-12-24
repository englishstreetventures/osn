import { describe, expect, it } from "vitest";

import {
  buildClearCookie,
  buildClearHostCookies,
  buildCookie,
  buildHostCookie,
  buildHostCookieSet,
  hostCookieName,
  parseCookie,
  parseHostCookie,
} from "../src/cookie";

describe("hostCookieName", () => {
  it("adds __Host- when secure is true and leaves the base name when false", () => {
    expect(hostCookieName("cire_session", true)).toBe("__Host-cire_session");
    expect(hostCookieName("cire_session", false)).toBe("cire_session");
  });
});

describe("buildCookie / buildClearCookie", () => {
  it("builds a host-only HttpOnly SameSite=Lax Path=/ cookie", () => {
    const cookie = buildCookie("example", "tok.123_abc-Z", { secure: true, maxAgeSeconds: 300 });
    expect(cookie).toBe(
      "example=tok.123_abc-Z; Path=/; HttpOnly; SameSite=Lax; Max-Age=300; Secure",
    );
  });

  it("throws TypeError on empty or header-breaking values", () => {
    expect(() => buildCookie("example", "", { secure: false, maxAgeSeconds: 60 })).toThrow(
      TypeError,
    );
    expect(() =>
      buildCookie("example", "bad; Domain=evil.test", { secure: true, maxAgeSeconds: 60 }),
    ).toThrow(TypeError);
  });

  it("builds a matching clear header with Max-Age=0", () => {
    expect(buildClearCookie("example", { secure: true })).toBe(
      "example=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure",
    );
    expect(buildClearCookie("example", { secure: false })).toBe(
      "example=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
    );
  });
});

describe("buildHostCookie / buildHostCookieSet / buildClearHostCookies", () => {
  it("buildHostCookie prefixes with __Host- only when secure is true", () => {
    expect(buildHostCookie("cire_org_session", "tok1", { secure: true, maxAgeSeconds: 60 })).toBe(
      "__Host-cire_org_session=tok1; Path=/; HttpOnly; SameSite=Lax; Max-Age=60; Secure",
    );
    expect(buildHostCookie("cire_org_session", "tok1", { secure: false, maxAgeSeconds: 60 })).toBe(
      "cire_org_session=tok1; Path=/; HttpOnly; SameSite=Lax; Max-Age=60",
    );
  });

  it("buildHostCookieSet sets __Host- and clears the legacy unprefixed cookie when secure is true", () => {
    const set = buildHostCookieSet("pulse_web_session", "tok1", {
      secure: true,
      maxAgeSeconds: 604800,
    });
    expect(set).toEqual([
      "__Host-pulse_web_session=tok1; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure",
      "pulse_web_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure",
    ]);
  });

  it("buildHostCookieSet emits a single unprefixed cookie when secure is false", () => {
    const set = buildHostCookieSet("pulse_web_session", "tok1", {
      secure: false,
      maxAgeSeconds: 604800,
    });
    expect(set).toEqual(["pulse_web_session=tok1; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800"]);
  });

  it("buildClearHostCookies clears both __Host- and legacy when secure is true, and only legacy when false", () => {
    expect(buildClearHostCookies("cire_session", { secure: true })).toEqual([
      "__Host-cire_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure",
      "cire_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure",
    ]);
    expect(buildClearHostCookies("cire_session", { secure: false })).toEqual([
      "cire_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
    ]);
  });
});

describe("parseCookie / parseHostCookie", () => {
  it("reads only __Host-<name> when secure is true and ignores unprefixed cookies", () => {
    expect(parseHostCookie("cire_session=legacy", "cire_session", true)).toBeNull();
    expect(parseHostCookie("__Host-cire_session=strict", "cire_session", true)).toBe("strict");
    expect(
      parseHostCookie("cire_session=legacy; __Host-cire_session=strict", "cire_session", true),
    ).toBe("strict");
  });

  it("reads only unprefixed <name> when secure is false and ignores __Host-", () => {
    expect(parseHostCookie("__Host-cire_session=strict", "cire_session", false)).toBeNull();
    expect(parseHostCookie("cire_session=local", "cire_session", false)).toBe("local");
  });

  it("returns null on absent, empty, or prefix-similar cookie names", () => {
    expect(parseCookie(null, "cire_session")).toBeNull();
    expect(parseCookie("cire_session=", "cire_session")).toBeNull();
    expect(parseCookie("cire_session_old=abc", "cire_session")).toBeNull();
  });
});
