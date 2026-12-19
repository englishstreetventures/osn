import { describe, expect, test } from "bun:test";

import { ConfigRefused, readConfig } from "../src/config";

const refusal = (env: Record<string, string | undefined>): ConfigRefused => {
  try {
    readConfig(env);
  } catch (error) {
    if (error instanceof ConfigRefused) return error;
    throw error;
  }
  throw new Error("readConfig took a configuration it must refuse");
};

describe("boot refuses a listen host that is not loopback", () => {
  test.each(["0.0.0.0", "10.0.0.1", "::", "192.168.1.20", "example.test", "[::1]", "127.0.0.2"])(
    "BILLING_LOCAL_HOST=%s",
    (host) => {
      const refused = refusal({ BILLING_LOCAL_HOST: host });
      expect(refused.variable).toBe("BILLING_LOCAL_HOST");
    },
  );

  test("127.0.0.1, localhost and ::1 are taken, and unset is 127.0.0.1", () => {
    expect(readConfig({ BILLING_LOCAL_HOST: "localhost" }).host).toBe("localhost");
    expect(readConfig({ BILLING_LOCAL_HOST: "::1" }).host).toBe("::1");
    expect(readConfig({}).host).toBe("127.0.0.1");
  });
});

describe("boot refuses a Stripe key that is not a test-mode key", () => {
  test.each([
    "sk_live_not_a_key",
    "rk_live_not_a_key",
    "pk_test_publishable",
    "whsec_signing",
    "sk_testing",
    "anything",
  ])("BILLING_STRIPE_SECRET_KEY=%s, never echoing the key", (key) => {
    const refused = refusal({ BILLING_STRIPE_SECRET_KEY: key });
    expect(refused.variable).toBe("BILLING_STRIPE_SECRET_KEY");
    expect(refused.message).not.toContain(key);
  });

  test("a test-mode secret or restricted key is taken, and unset or blank draws a new sk_test_local_ key each time", () => {
    expect(readConfig({ BILLING_STRIPE_SECRET_KEY: "rk_test_abc" }).secretKey).toBe("rk_test_abc");
    expect(readConfig({ BILLING_STRIPE_SECRET_KEY: "sk_test_abc" }).secretKey).toBe("sk_test_abc");
    const drawn = [
      readConfig({}).secretKey,
      readConfig({ BILLING_STRIPE_SECRET_KEY: "" }).secretKey,
    ];
    for (const key of drawn) expect(key).toMatch(/^sk_test_local_[0-9a-f]{64}$/);
    expect(drawn[0]).not.toBe(drawn[1]);
  });
});

describe("boot refuses a listen port that is not a port number", () => {
  test.each(["abc", "70000", "-1", "80.5", "0x50", "65536"])("BILLING_LOCAL_PORT=%s", (port) => {
    const refused = refusal({ BILLING_LOCAL_PORT: port });
    expect(refused.variable).toBe("BILLING_LOCAL_PORT");
  });

  test("0 takes any free port, 65535 is taken, and unset is 8790", () => {
    expect(readConfig({ BILLING_LOCAL_PORT: "0" }).port).toBe(0);
    expect(readConfig({ BILLING_LOCAL_PORT: "65535" }).port).toBe(65_535);
    expect(readConfig({}).port).toBe(8790);
  });

  test("PORT, which portless sets, is taken when BILLING_LOCAL_PORT is unset, and refused by its own name", () => {
    expect(readConfig({ PORT: "4123" }).port).toBe(4123);
    expect(readConfig({ PORT: "4123", BILLING_LOCAL_PORT: "8791" }).port).toBe(8791);
    expect(refusal({ PORT: "abc" }).variable).toBe("PORT");
  });
});

describe("boot refuses a BILLING_EVENTS_URL that is not a bare loopback or portless origin", () => {
  test.each([
    "https://cire-api.example.test",
    "http://10.0.0.1:8787",
    "http://127.0.0.1:8787/queue",
    "http://127.0.0.1:8787/?to=x",
    "http://user:pass@127.0.0.1:8787",
    "http://x.localhost",
    "http://api.cire.localhost:1355",
    "https://api.cire.localhost/queue",
    "https://user:pass@api.cire.localhost",
    "https://api.cire.localhost.evil.example",
    "https://evil-localhost",
    "ftp://127.0.0.1",
    "not a url",
  ])("%s, never echoing the URL", (url) => {
    const refused = refusal({ BILLING_EVENTS_URL: url });
    expect(refused.variable).toBe("BILLING_EVENTS_URL");
    expect(refused.message).not.toContain(url);
  });

  test("a bare loopback origin is taken as its origin, and unset delivers nowhere", () => {
    expect(readConfig({ BILLING_EVENTS_URL: "http://127.0.0.1:8787/" }).eventsUrl).toBe(
      "http://127.0.0.1:8787",
    );
    expect(readConfig({ BILLING_EVENTS_URL: "http://[::1]:9" }).eventsUrl).toBe("http://[::1]:9");
    expect(readConfig({ BILLING_EVENTS_URL: "http://localhost:9" }).eventsUrl).toBe(
      "http://localhost:9",
    );
    expect(readConfig({}).eventsUrl).toBeNull();
  });

  test("a portless origin is taken over https alone", () => {
    expect(readConfig({ BILLING_EVENTS_URL: "https://x.localhost" }).eventsUrl).toBe(
      "https://x.localhost",
    );
    expect(
      readConfig({ BILLING_EVENTS_URL: "https://rsvp-sheet.api.cire.localhost:1355/" }).eventsUrl,
    ).toBe("https://rsvp-sheet.api.cire.localhost:1355");
  });
});
