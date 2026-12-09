import { describe, expect, it } from "vitest";

import { DEFAULT_MARKETING_URL, MARKETING_URL, resolveMarketingUrl } from "../../src/lib/invite";

describe("resolveMarketingUrl", () => {
  it("falls back to the apex for values that would loop or fail to navigate", () => {
    const unusable: [string, string | undefined][] = [
      ["unset", undefined],
      ["empty string (the `PUBLIC_MARKETING_URL=` case)", ""],
      ["whitespace only", "   "],
      ["root-relative path (resolves same-origin → loop)", "/foo"],
      ["bare path", "foo/bar"],
      ["protocol-relative", "//cireweddings.com"],
      ["not a URL at all", "not a url"],
      ["non-navigable scheme", "ftp://cireweddings.com"],
      ["javascript: scheme", "javascript:alert(1)"],
    ];

    const resolved = Object.fromEntries(unusable.map(([l, i]) => [l, resolveMarketingUrl(i)]));
    const allDefault = Object.fromEntries(unusable.map(([l]) => [l, DEFAULT_MARKETING_URL]));
    expect(resolved).toEqual(allDefault);
  });

  it("honours an absolute http(s) override, so preview deploys can repoint it", () => {
    expect(resolveMarketingUrl("https://staging.example.com")).toBe("https://staging.example.com/");
    expect(resolveMarketingUrl("http://localhost:4323")).toBe("http://localhost:4323/");
    expect(resolveMarketingUrl("  https://example.com/landing  ")).toBe(
      "https://example.com/landing",
    );
  });
});

describe("MARKETING_URL", () => {
  it("is an absolute off-origin http(s) URL, so `/` can never redirect to itself", () => {
    const url = new URL(MARKETING_URL);
    expect(["http:", "https:"]).toContain(url.protocol);
    expect(url.hostname).not.toBe("invite.cireweddings.com");
  });
});
