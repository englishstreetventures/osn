import { describe, it, expect } from "bun:test";

import {
  buildOidcTxCookie,
  buildOidcTxCookies,
  buildOrganiserSessionCookie,
  buildOrganiserSessionCookies,
  buildSessionCookie,
  buildSessionCookies,
  clearOidcTxCookie,
  clearOidcTxCookies,
  clearOrganiserSessionCookie,
  clearOrganiserSessionCookies,
  clearSessionCookie,
  clearSessionCookies,
  parseOidcTxCookie,
  parseOrganiserSessionToken,
  parseSessionToken,
} from "../../src/lib/cookie";

describe("buildSessionCookie / buildSessionCookies", () => {
  it("uses __Host- and Secure when requested, and clears legacy in the pair", () => {
    const out = buildSessionCookie("abc", { secure: true, maxAgeSeconds: 60 });
    expect(out).toStartWith("__Host-cire_session=abc;");
    expect(out).toContain("Secure");
    expect(out).toContain("Path=/");
    expect(out).not.toContain("Domain=");

    const pair = buildSessionCookies("abc", { secure: true, maxAgeSeconds: 60 });
    expect(pair).toHaveLength(2);
    expect(pair[0]).toStartWith("__Host-cire_session=abc;");
    expect(pair[1]).toStartWith("cire_session=;");
    expect(pair[1]).toContain("Max-Age=0");
    expect(pair[1]).toContain("Secure");

    const local = buildSessionCookies("abc", { secure: false, maxAgeSeconds: 60 });
    expect(local).toHaveLength(1);
    expect(local[0]).toStartWith("cire_session=abc;");
    expect(local[0]).not.toContain("Secure");
  });

  it("throws TypeError on a token containing invalid chars", () => {
    expect(() =>
      buildSessionCookie("bad token with spaces", { secure: false, maxAgeSeconds: 60 }),
    ).toThrow(TypeError);
  });

  it("throws TypeError on an empty token", () => {
    expect(() => buildSessionCookie("", { secure: false, maxAgeSeconds: 60 })).toThrow(TypeError);
  });
});

describe("clear*Cookie / clear*Cookies", () => {
  it("clears both __Host- and legacy when secure is true, and only legacy when false", () => {
    expect(clearSessionCookie({ secure: true })).toStartWith("__Host-cire_session=;");
    expect(clearSessionCookies({ secure: true })).toHaveLength(2);
    expect(clearSessionCookies({ secure: false })).toHaveLength(1);

    expect(clearOrganiserSessionCookie({ secure: true })).toStartWith("__Host-cire_org_session=;");
    expect(clearOrganiserSessionCookies({ secure: true })).toHaveLength(2);
    expect(clearOrganiserSessionCookies({ secure: false })).toHaveLength(1);

    expect(clearOidcTxCookie({ secure: true })).toStartWith("__Host-cire_oidc_tx=;");
    expect(clearOidcTxCookies({ secure: true })).toHaveLength(2);
    expect(clearOidcTxCookies({ secure: false })).toHaveLength(1);
  });
});

describe("buildOrganiserSessionCookie / buildOidcTxCookie", () => {
  it("prefixes with __Host- only when secure is true", () => {
    expect(buildOrganiserSessionCookie("tok", { secure: true, maxAgeSeconds: 60 })).toStartWith(
      "__Host-cire_org_session=tok;",
    );
    expect(buildOrganiserSessionCookies("tok", { secure: true, maxAgeSeconds: 60 })).toHaveLength(
      2,
    );
    expect(buildOidcTxCookie("a.b", { secure: true, maxAgeSeconds: 60 })).toStartWith(
      "__Host-cire_oidc_tx=a.b;",
    );
    expect(buildOidcTxCookies("a.b", { secure: true, maxAgeSeconds: 60 })).toHaveLength(2);
  });
});

describe("parse* helpers", () => {
  it("returns null for a null header", () => {
    expect(parseSessionToken(null, false)).toBeNull();
    expect(parseOrganiserSessionToken(null, true)).toBeNull();
    expect(parseOidcTxCookie(null, true)).toBeNull();
  });

  it("returns null when cookie is absent", () => {
    expect(parseSessionToken("foo=bar; baz=qux", false)).toBeNull();
  });

  it("reads strictly by secure flag (__Host- over HTTPS, unprefixed over HTTP)", () => {
    expect(parseSessionToken("cire_session=abc", false)).toBe("abc");
    expect(parseSessionToken("foo=1; cire_session=abc; bar=2", false)).toBe("abc");
    expect(parseSessionToken("cire_session=abc", true)).toBeNull();
    expect(parseSessionToken("__Host-cire_session=abc", true)).toBe("abc");
    expect(parseSessionToken("__Host-cire_session=abc", false)).toBeNull();

    expect(parseOrganiserSessionToken("cire_org_session=org", false)).toBe("org");
    expect(parseOrganiserSessionToken("cire_org_session=org", true)).toBeNull();
    expect(parseOrganiserSessionToken("__Host-cire_org_session=org", true)).toBe("org");
    expect(parseOidcTxCookie("cire_oidc_tx=a.b", true)).toBeNull();
    expect(parseOidcTxCookie("__Host-cire_oidc_tx=a.b", true)).toBe("a.b");
  });

  it("returns null on empty value", () => {
    expect(parseSessionToken("cire_session=", false)).toBeNull();
    expect(parseSessionToken("__Host-cire_session=", true)).toBeNull();
  });
});
