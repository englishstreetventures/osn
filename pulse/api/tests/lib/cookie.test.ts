import { describe, expect, it } from "vitest";

import {
  buildOidcTxCookie,
  buildOidcTxCookies,
  buildWebSessionCookie,
  buildWebSessionCookies,
  clearOidcTxCookie,
  clearOidcTxCookies,
  clearWebSessionCookie,
  clearWebSessionCookies,
  hasWebSessionCookie,
  parseOidcTxCookie,
  parseWebSessionToken,
} from "../../src/lib/cookie";

describe("pulse_web_session", () => {
  it("uses __Host- prefix, host-scoped, HttpOnly, Lax and Secure when secure is true", () => {
    const cookie = buildWebSessionCookie("tok_abc123", { secure: true, maxAgeSeconds: 604_800 });
    expect(cookie).toContain("__Host-pulse_web_session=tok_abc123");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Max-Age=604800");
    expect(cookie).toContain("Secure");
    expect(cookie).not.toContain("Domain=");

    const set = buildWebSessionCookies("tok_abc123", { secure: true, maxAgeSeconds: 604_800 });
    expect(set).toHaveLength(2);
    expect(set[0]).toContain("__Host-pulse_web_session=tok_abc123");
    expect(set[1]).toContain("pulse_web_session=;");
    expect(set[1]).toContain("Max-Age=0");
    expect(set[1]).toContain("Secure");
  });

  it("drops __Host- and Secure on a plaintext local tier", () => {
    const cookie = buildWebSessionCookie("tok_abc123", { secure: false, maxAgeSeconds: 60 });
    expect(cookie).toContain("pulse_web_session=tok_abc123");
    expect(cookie).not.toContain("__Host-");
    expect(cookie).not.toContain("Secure");
    expect(buildWebSessionCookies("tok_abc123", { secure: false, maxAgeSeconds: 60 })).toHaveLength(
      1,
    );
  });

  it("clears with matching attributes and Max-Age=0 (and legacy when secure)", () => {
    const cookie = clearWebSessionCookie({ secure: true });
    expect(cookie).toContain("__Host-pulse_web_session=;");
    expect(cookie).toContain("Max-Age=0");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("Secure");
    expect(cookie).not.toContain("Domain=");

    const both = clearWebSessionCookies({ secure: true });
    expect(both).toHaveLength(2);
    expect(both[0]).toContain("__Host-pulse_web_session=;");
    expect(both[1]).toContain("pulse_web_session=;");
    expect(clearWebSessionCookies({ secure: false })).toHaveLength(1);
  });

  it("parses strictly by secure flag (__Host- over HTTPS, unprefixed over HTTP)", () => {
    expect(parseWebSessionToken("other=1; pulse_web_session=tok_abc123; last=2", false)).toBe(
      "tok_abc123",
    );
    expect(parseWebSessionToken("pulse_web_session=tok_abc123", true)).toBeNull();
    expect(parseWebSessionToken("__Host-pulse_web_session=tok_abc123", true)).toBe("tok_abc123");
    expect(parseWebSessionToken("__Host-pulse_web_session=tok_abc123", false)).toBeNull();
  });

  it("returns null for no header, a missing cookie, or an emptied one", () => {
    expect(parseWebSessionToken(null, false)).toBeNull();
    expect(parseWebSessionToken("other=1", false)).toBeNull();
    expect(parseWebSessionToken("pulse_web_session=", false)).toBeNull();
    expect(parseWebSessionToken("__Host-pulse_web_session=", true)).toBeNull();
  });

  it("does not confuse a prefix-sharing cookie name for the session", () => {
    expect(parseWebSessionToken("pulse_web_session_old=tok_abc123", false)).toBeNull();
  });

  it("hasWebSessionCookie is the origin guard's presence signal", () => {
    expect(hasWebSessionCookie("pulse_web_session=tok_abc123", false)).toBe(true);
    expect(hasWebSessionCookie("__Host-pulse_web_session=tok_abc123", true)).toBe(true);
    expect(hasWebSessionCookie("pulse_web_session=tok_abc123", true)).toBe(false);
    expect(hasWebSessionCookie("pulse_oidc_tx=payload.sig", false)).toBe(false);
    expect(hasWebSessionCookie(null, true)).toBe(false);
  });
});

describe("pulse_oidc_tx", () => {
  it("round-trips the dotted `<payload>.<hmac>` value under __Host- when secure", () => {
    const value = "eyJhIjoiYiJ9.c2lnbmF0dXJl";
    const cookie = buildOidcTxCookie(value, { secure: true, maxAgeSeconds: 600 });
    expect(cookie).toContain(`__Host-pulse_oidc_tx=${value}`);
    expect(cookie).toContain("Max-Age=600");
    expect(parseOidcTxCookie(cookie.split(";")[0] ?? "", true)).toBe(value);
    expect(parseOidcTxCookie(`pulse_oidc_tx=${value}`, true)).toBeNull();
    expect(buildOidcTxCookies(value, { secure: true, maxAgeSeconds: 600 })).toHaveLength(2);
  });

  it("clears independently of the session cookie", () => {
    const cookie = clearOidcTxCookie({ secure: false });
    expect(cookie).toContain("pulse_oidc_tx=;");
    expect(cookie).toContain("Max-Age=0");
    expect(cookie).not.toContain("pulse_web_session");
    expect(clearOidcTxCookies({ secure: true })).toHaveLength(2);
  });

  it("rejects a value that would corrupt the Set-Cookie header", () => {
    expect(() =>
      buildOidcTxCookie("evil; Domain=example.com", { secure: true, maxAgeSeconds: 60 }),
    ).toThrow(TypeError);
  });

  it("is a different cookie from the session — neither parser reads the other", () => {
    const header = "__Host-pulse_web_session=tok_abc123; __Host-pulse_oidc_tx=payload.sig";
    expect(parseWebSessionToken(header, true)).toBe("tok_abc123");
    expect(parseOidcTxCookie(header, true)).toBe("payload.sig");
  });
});
