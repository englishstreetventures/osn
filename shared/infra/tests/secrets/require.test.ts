import { Redacted } from "effect";
import { describe, expect, test } from "vitest";

import { tierSecrets, type WorkerKey } from "../../src/secrets/inventory";
import {
  MissingSecretsError,
  requireSecrets,
  requireSeedValue,
  SeedValueError,
} from "../../src/secrets/require";
import type { Tier } from "../../src/stage";

const RULE_ABIDING: Readonly<Record<string, string>> = {
  STRIPE_SECRET_KEY: "sk_test_value-of-STRIPE_SECRET_KEY",
  BILLING_STRIPE_SECRET_KEY: "rk_test_value-of-BILLING_STRIPE_SECRET_KEY",
  STRIPE_BILLING_WEBHOOK_SECRET: "whsec_value-of-STRIPE_BILLING_WEBHOOK_SECRET",
  DEV_LOGIN_SECRET: "value-of-DEV_LOGIN_SECRET-32-characters-or-more",
  INTERNAL_SERVICE_SECRET: "value-of-INTERNAL_SERVICE_SECRET-32-characters",
  CIRE_GUEST_LINK_SECRET: "value-of-CIRE_GUEST_LINK_SECRET-32-characters",
  OSN_ARC_KID_SECRET: "value-of-OSN_ARC_KID_SECRET-32-characters-or-more",
};

const envFor = (worker: WorkerKey, tier: Tier): Record<string, string> =>
  Object.fromEntries(
    tierSecrets(worker, tier).secrets.map((name) => [
      name,
      RULE_ABIDING[name] ?? `value-of-${name}`,
    ]),
  );

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
}

describe("requireSecrets", () => {
  test("returns every inventory secret for the tier, redacted", () => {
    const out = requireSecrets({ worker: "osn-api", stage: "dev", env: envFor("osn-api", "dev") });
    expect(Object.keys(out).toSorted()).toEqual([...tierSecrets("osn-api", "dev").secrets]);
    for (const value of Object.values(out)) expect(Redacted.isRedacted(value)).toBe(true);
    expect(Redacted.value(out.OSN_PAIRWISE_SALT)).toBe("value-of-OSN_PAIRWISE_SALT");
  });

  test("SW1: production reads no secret: whatever the job's env holds, nothing is returned to upload", () => {
    for (const worker of [
      "osn-api",
      "billing-api-cire",
      "cire-api",
      "zap-api",
      "cire-invites",
    ] as const) {
      const row = tierSecrets(worker, "production");
      expect(row.source).toBe("worker");
      const names = [...row.secrets, ...row.optional, ...row.forbidden, "DEV_LOGIN_SECRET"];
      const set = Object.fromEntries(names.map((name) => [name, `value-of-${name}`]));
      expect(requireSecrets({ worker, stage: "production", env: set })).toEqual({});
      const broken = Object.fromEntries(names.map((name) => [name, " short\n"]));
      expect(requireSecrets({ worker, stage: "production", env: broken })).toEqual({});
      expect(requireSecrets({ worker, stage: "production", env: {} })).toEqual({});
    }
  });

  test("a dev stage never receives a secret its tier does not declare", () => {
    const env = { ...envFor("zap-api", "dev"), GROWTHBOOK_CLIENT_KEY: "present-in-env" };
    const out = requireSecrets({ worker: "zap-api", stage: "dev", env });
    expect(out).not.toHaveProperty("GROWTHBOOK_CLIENT_KEY");
  });

  test("names every missing or empty secret in one error", () => {
    const env: Record<string, string | undefined> = { ...envFor("cire-api", "dev") };
    delete env.CIRE_API_ARC_KEY_ID;
    delete env.CIRE_OIDC_CLIENT_SECRET;
    env.STRIPE_SECRET_KEY = "";
    env.STRIPE_WEBHOOK_SECRET = "   ";
    const error = thrown(() => requireSecrets({ worker: "cire-api", stage: "dev", env }));
    expect(error).toBeInstanceOf(MissingSecretsError);
    expect((error as MissingSecretsError).missing).toEqual([
      "CIRE_API_ARC_KEY_ID",
      "CIRE_OIDC_CLIENT_SECRET",
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
    ]);
  });

  test("refuses a value with surrounding whitespace, naming it but never printing it", () => {
    const env = { ...envFor("osn-api", "dev"), OSN_PAIRWISE_SALT: "s3cr3t-salt-value\n" };
    const error = thrown(() => requireSecrets({ worker: "osn-api", stage: "dev", env }));
    expect((error as MissingSecretsError).malformed).toEqual(["OSN_PAIRWISE_SALT"]);
    expect((error as Error).message).toContain("OSN_PAIRWISE_SALT");
    expect((error as Error).message).not.toContain("s3cr3t-salt-value");
  });

  test("no value reaches the error message", () => {
    const env: Record<string, string | undefined> = { ...envFor("osn-api", "dev") };
    delete env.RESEND_API_KEY;
    const message = (
      thrown(() => requireSecrets({ worker: "osn-api", stage: "dev", env })) as Error
    ).message;
    const leaked = Object.values(env).filter(
      (value) => value !== undefined && message.includes(value),
    );
    expect(leaked).toEqual([]);
  });

  test("refuses an optional value of only whitespace rather than dropping the secret", () => {
    const env = { ...envFor("osn-api", "dev"), OSN_TOTP_ENCRYPTION_KEY_PREVIOUS: "\n" };
    const error = thrown(() => requireSecrets({ worker: "osn-api", stage: "dev", env }));
    expect(error).toBeInstanceOf(MissingSecretsError);
    expect((error as MissingSecretsError).malformed).toEqual(["OSN_TOTP_ENCRYPTION_KEY_PREVIOUS"]);
  });

  test("refuses a padded optional value like a required one", () => {
    const env = { ...envFor("osn-api", "dev"), OSN_TOTP_ENCRYPTION_KEY_PREVIOUS: " outgoing-key" };
    const error = thrown(() => requireSecrets({ worker: "osn-api", stage: "dev", env }));
    expect((error as MissingSecretsError).malformed).toEqual(["OSN_TOTP_ENCRYPTION_KEY_PREVIOUS"]);
  });
});

describe("SH1: requireSecrets refuses a dev secret that breaks its tier's rule before anything uploads", () => {
  test.each([
    "sk_live_51Hx0placeholder",
    "rk_live_51Hx0placeholder",
    "pk_test_51Hx0",
    "sk_test-51Hx0",
    "whsec_0",
  ])(
    "STRIPE_SECRET_KEY %s on dev: refused, naming the secret and the rule, never the value",
    (value) => {
      const env = { ...envFor("cire-api", "dev"), STRIPE_SECRET_KEY: value };
      const error = thrown(() => requireSecrets({ worker: "cire-api", stage: "dev", env }));
      expect(error).toBeInstanceOf(MissingSecretsError);
      expect(error).toMatchObject({
        missing: [],
        malformed: [],
        breaksRule: ["STRIPE_SECRET_KEY"],
      });
      const { message } = error as Error;
      expect(message).toContain("STRIPE_SECRET_KEY");
      expect(message).toContain("sk_test_ or rk_test_");
      expect(message).not.toContain(value);
    },
  );

  test.each(["sk_live_51Hx0placeholder", "rk_live_51Hx0placeholder", "pk_test_51Hx0", "whsec_0"])(
    "BILLING_STRIPE_SECRET_KEY %s on dev: refused, naming the secret and the rule, never the value",
    (value) => {
      const env = { ...envFor("billing-api-cire", "dev"), BILLING_STRIPE_SECRET_KEY: value };
      const error = thrown(() => requireSecrets({ worker: "billing-api-cire", stage: "dev", env }));
      expect(error).toMatchObject({ breaksRule: ["BILLING_STRIPE_SECRET_KEY"] });
      expect((error as Error).message).toContain("sk_test_ or rk_test_");
      expect((error as Error).message).not.toContain(value);
    },
  );

  test.each(["sk_test_51Hx0placeholder", "whsec-0"])(
    "STRIPE_BILLING_WEBHOOK_SECRET %s on dev: refused, naming the secret and the rule, never the value",
    (value) => {
      const env = { ...envFor("billing-api-cire", "dev"), STRIPE_BILLING_WEBHOOK_SECRET: value };
      const error = thrown(() => requireSecrets({ worker: "billing-api-cire", stage: "dev", env }));
      expect(error).toMatchObject({ breaksRule: ["STRIPE_BILLING_WEBHOOK_SECRET"] });
      expect((error as Error).message).toContain("whsec_");
      expect((error as Error).message).not.toContain(value);
    },
  );

  test("the billing Worker on dev takes a test-mode or restricted key and a webhook signing secret", () => {
    for (const key of ["sk_test_51Hx0placeholder", "rk_test_51Hx0placeholder"]) {
      const env = {
        ...envFor("billing-api-cire", "dev"),
        BILLING_STRIPE_SECRET_KEY: key,
        STRIPE_BILLING_WEBHOOK_SECRET: "whsec_placeholder",
      };
      const out = requireSecrets({ worker: "billing-api-cire", stage: "dev", env });
      expect(Redacted.value(out.BILLING_STRIPE_SECRET_KEY)).toBe(key);
      expect(Redacted.value(out.STRIPE_BILLING_WEBHOOK_SECRET)).toBe("whsec_placeholder");
    }
  });

  test.each([
    ["an admin key", "sk-ant-admin01-placeholder"],
    ["an OAuth token", "sk-ant-oat01-placeholder"],
    ["an OAuth refresh token", "sk-ant-ort01-placeholder"],
    ["a session key", "sk-ant-sid01-placeholder"],
    ["a request token", "sk-ant-req-placeholder"],
    ["a key with a space in it", "sk-ant-placeholder one"],
    ["a key with a line break in it", "sk-ant-placeholder\none"],
    ["another provider's key", "sk-proj-placeholder"],
    ["the prefix alone", "sk-ant-"],
    ["a key pasted with its name", "MUSUBI_AI_ANTHROPIC_KEY=sk-ant-placeholder"],
  ])(
    "MUSUBI_AI_ANTHROPIC_KEY holding %s on dev: refused, naming the secret and the rule, never the value",
    (_what, value) => {
      const env = { MUSUBI_AI_ANTHROPIC_KEY: value };
      const error = thrown(() => requireSecrets({ worker: "musubi-ai", stage: "dev", env }));
      expect(error).toBeInstanceOf(MissingSecretsError);
      expect(error).toMatchObject({
        missing: [],
        malformed: [],
        breaksRule: ["MUSUBI_AI_ANTHROPIC_KEY"],
      });
      const { message } = error as Error;
      expect(message).toContain(
        "MUSUBI_AI_ANTHROPIC_KEY (must be an Anthropic API key, starting sk-ant-, with no whitespace in it, and not an admin key, an OAuth token, a session key or a request token)",
      );
      expect(message.replace("starting sk-ant-,", "")).not.toContain(value);
    },
  );

  test("MUSUBI_AI_ANTHROPIC_KEY on dev takes an ordinary key, and is left out while unset or empty", () => {
    const uploaded = (key: string | undefined) =>
      Object.entries(
        requireSecrets({
          worker: "musubi-ai",
          stage: "dev",
          env: { MUSUBI_AI_ANTHROPIC_KEY: key },
        }),
      ).map(([name, value]) => [name, Redacted.value(value)]);
    for (const key of [
      "sk-ant-placeholder",
      "sk-ant-abc01-Place_holder-0",
      "sk-ant-svc01-placeholder",
      "sk-ant-place.holder+/=",
    ]) {
      expect(uploaded(key)).toEqual([["MUSUBI_AI_ANTHROPIC_KEY", key]]);
    }
    expect(uploaded(undefined)).toEqual([]);
    expect(uploaded("")).toEqual([]);
  });

  test.each([
    ["a URL", "https://placeholder.cloudflareaccess.com"],
    ["a host with a path", "placeholder.cloudflareaccess.com/cdn-cgi"],
    ["a host with a closing slash", "placeholder.cloudflareaccess.com/"],
    ["a host with a port", "placeholder.cloudflareaccess.com:443"],
    ["a bare team name", "placeholder-team"],
    ["a team's display name", "Placeholder Team"],
    ["a host with an empty label", "placeholder..cloudflareaccess.com"],
    ["a second line", "placeholder.cloudflareaccess.com\nplaceholder"],
  ])(
    "SUPPORT_ACCESS_TEAM holding %s on dev: refused, naming the setting and the rule, never the value",
    (_what, value) => {
      const env = { SUPPORT_ACCESS_TEAM: value };
      const error = thrown(() => requireSecrets({ worker: "musubi-support", stage: "dev", env }));
      expect(error).toBeInstanceOf(MissingSecretsError);
      expect(error).toMatchObject({
        missing: [],
        malformed: [],
        breaksRule: ["SUPPORT_ACCESS_TEAM"],
      });
      const { message } = error as Error;
      expect(message).toContain(
        "SUPPORT_ACCESS_TEAM (must be the Access team's host alone, <team>.cloudflareaccess.com, with no scheme, port or path)",
      );
      expect(message.toLowerCase()).not.toContain("placeholder");
    },
  );

  test.each([
    ["a name alone", "placeholder"],
    ["an address with no dot in its host", "placeholder@localhost"],
    ["an address with no name", "@placeholder.test"],
    ["a display name with the address", "Placeholder <placeholder@example.test>"],
    ["an address in angle brackets", "<placeholder@example.test>"],
    ["a mailto link", "mailto:placeholder@example.test"],
    ["two addresses", "placeholder@example.test,placeholder@example.test"],
    ["a second line", "placeholder@example.test\nplaceholder"],
  ])(
    "SUPPORT_OPERATOR_EMAIL holding %s on dev: refused, naming the setting and the rule, never the value",
    (_what, value) => {
      const env = { SUPPORT_OPERATOR_EMAIL: value };
      const error = thrown(() => requireSecrets({ worker: "musubi-support", stage: "dev", env }));
      expect(error).toBeInstanceOf(MissingSecretsError);
      expect(error).toMatchObject({
        missing: [],
        malformed: [],
        breaksRule: ["SUPPORT_OPERATOR_EMAIL"],
      });
      const { message } = error as Error;
      expect(message).toContain(
        "SUPPORT_OPERATOR_EMAIL (must be one email address alone, with no display name)",
      );
      expect(message.toLowerCase()).not.toContain("placeholder");
    },
  );

  test("the support Worker on dev takes a team's host and an address as they are written", () => {
    for (const [team, operator] of [
      ["placeholder.cloudflareaccess.com", "placeholder@example.test"],
      ["Placeholder.CloudflareAccess.com", "First.Last+support@Mail.Example.test"],
    ] as const) {
      const env = { SUPPORT_ACCESS_TEAM: team, SUPPORT_OPERATOR_EMAIL: operator };
      const out = requireSecrets({ worker: "musubi-support", stage: "dev", env });
      expect(
        Object.fromEntries(
          Object.entries(out).map(([name, value]) => [name, Redacted.value(value)]),
        ),
      ).toEqual(env);
    }
  });

  test("STRIPE_SECRET_KEY on dev takes a test-mode secret or restricted key", () => {
    for (const value of ["sk_test_51Hx0placeholder", "rk_test_51Hx0placeholder"]) {
      const env = { ...envFor("cire-api", "dev"), STRIPE_SECRET_KEY: value };
      const out = requireSecrets({ worker: "cire-api", stage: "dev", env });
      expect(Redacted.value(out.STRIPE_SECRET_KEY)).toBe(value);
    }
  });

  test.each(["1", "2", "3"])(
    "SUPPORT_TURNSTILE_SECRET_KEY holding Cloudflare's test secret %sx…AA on dev: refused, naming the secret and the rule, never the value",
    (first) => {
      const value = `${first}x${"0".repeat(31)}AA`;
      const env = { ...envFor("cire-api", "dev"), SUPPORT_TURNSTILE_SECRET_KEY: value };
      const error = thrown(() => requireSecrets({ worker: "cire-api", stage: "dev", env }));
      expect(error).toMatchObject({
        missing: [],
        malformed: [],
        breaksRule: ["SUPPORT_TURNSTILE_SECRET_KEY"],
      });
      const { message } = error as Error;
      expect(message).toContain(
        "SUPPORT_TURNSTILE_SECRET_KEY (must be a Turnstile widget's own secret, not one of the test secrets Cloudflare publishes)",
      );
      expect(message).not.toContain(value);
    },
  );

  test("SUPPORT_TURNSTILE_SECRET_KEY on dev takes a widget's own secret, and is left out while unset or empty", () => {
    const name = "SUPPORT_TURNSTILE_SECRET_KEY";
    const uploaded = (value: string | undefined) => {
      const env = { ...envFor("cire-api", "dev"), [name]: value };
      const held = requireSecrets({ worker: "cire-api", stage: "dev", env })[name];
      return held === undefined ? undefined : Redacted.value(held);
    };
    const widget = "0x4AAAAAAA-placeholder_0000000000AA";
    expect(uploaded(widget)).toBe(widget);
    expect(uploaded(undefined)).toBeUndefined();
    expect(uploaded("")).toBeUndefined();
  });

  test("DEV_LOGIN_SECRET under 32 characters is refused on dev and in an investigation stage; 32 is taken", () => {
    const short = "s3cr3t".padEnd(31, "x");
    for (const stage of ["dev", "probe"]) {
      const env = { ...envFor("osn-api", "dev"), DEV_LOGIN_SECRET: short };
      const error = thrown(() => requireSecrets({ worker: "osn-api", stage, env }));
      expect(error).toMatchObject({ breaksRule: ["DEV_LOGIN_SECRET"] });
      expect((error as Error).message).toContain("DEV_LOGIN_SECRET");
      expect((error as Error).message).toContain("at least 32 characters");
      expect((error as Error).message).not.toContain(short);
    }
    const env = { ...envFor("osn-api", "dev"), DEV_LOGIN_SECRET: "s3cr3t".padEnd(32, "x") };
    expect(
      Redacted.value(requireSecrets({ worker: "osn-api", stage: "dev", env }).DEV_LOGIN_SECRET),
    ).toBe("s3cr3t".padEnd(32, "x"));
  });

  test("CIRE_INTERNAL_REVOKE_SECRET under 32 characters is refused on dev and in an investigation stage for both Workers that hold it; 32 is taken", () => {
    const short = "s3cr3t".padEnd(31, "x");
    for (const stage of ["dev", "probe"] as const) {
      for (const worker of ["osn-api", "cire-api"] as const) {
        const env = { ...envFor(worker, "dev"), CIRE_INTERNAL_REVOKE_SECRET: short };
        const error = thrown(() => requireSecrets({ worker, stage, env }));
        expect(error).toMatchObject({ breaksRule: ["CIRE_INTERNAL_REVOKE_SECRET"] });
        expect((error as Error).message).toContain("at least 32 characters");
        expect((error as Error).message).not.toContain(short);
        const long = {
          ...envFor(worker, "dev"),
          CIRE_INTERNAL_REVOKE_SECRET: "s3cr3t".padEnd(32, "x"),
        };
        expect(
          Redacted.value(requireSecrets({ worker, stage, env: long }).CIRE_INTERNAL_REVOKE_SECRET),
        ).toBe("s3cr3t".padEnd(32, "x"));
      }
    }
  });

  test("CIRE_OWNER_NOTICE_MARK_SECRET is required of cire-api on dev, refused under 32 characters, and taken at 32", () => {
    const name = "CIRE_OWNER_NOTICE_MARK_SECRET";
    const missing: Record<string, string> = { ...envFor("cire-api", "dev") };
    delete missing[name];
    expect(
      thrown(() => requireSecrets({ worker: "cire-api", stage: "dev", env: missing })),
    ).toMatchObject({
      missing: [name],
    });
    const short = "s3cr3t".padEnd(31, "x");
    const error = thrown(() =>
      requireSecrets({
        worker: "cire-api",
        stage: "dev",
        env: { ...envFor("cire-api", "dev"), [name]: short },
      }),
    );
    expect(error).toMatchObject({ breaksRule: [name] });
    expect((error as Error).message).toContain("at least 32 characters");
    expect((error as Error).message).not.toContain(short);
    const long = { ...envFor("cire-api", "dev"), [name]: "s3cr3t".padEnd(32, "x") };
    expect(
      Redacted.value(requireSecrets({ worker: "cire-api", stage: "dev", env: long })[name]),
    ).toBe("s3cr3t".padEnd(32, "x"));
  });

  test("CIRE_GUEST_LINK_SECRET is refused unset or under 32 characters for cire-api on dev, and taken at 32", () => {
    const name = "CIRE_GUEST_LINK_SECRET";
    const unset: Record<string, string> = { ...envFor("cire-api", "dev") };
    delete unset[name];
    expect(
      thrown(() => requireSecrets({ worker: "cire-api", stage: "dev", env: unset })),
    ).toMatchObject({ missing: [name] });
    const short = "s3cr3t".padEnd(31, "x");
    const error = thrown(() =>
      requireSecrets({
        worker: "cire-api",
        stage: "dev",
        env: { ...envFor("cire-api", "dev"), [name]: short },
      }),
    );
    expect(error).toMatchObject({ breaksRule: [name] });
    expect((error as Error).message).toContain("at least 32 characters");
    expect((error as Error).message).not.toContain(short);
    const long = { ...envFor("cire-api", "dev"), [name]: "s3cr3t".padEnd(32, "x") };
    expect(
      Redacted.value(requireSecrets({ worker: "cire-api", stage: "dev", env: long })[name]),
    ).toBe("s3cr3t".padEnd(32, "x"));
  });

  test("INTERNAL_SERVICE_SECRET under 32 characters is refused on dev for both Workers that hold it; 32 is taken", () => {
    const short = "s3cr3t".padEnd(31, "x");
    for (const worker of ["osn-api", "zap-api"] as const) {
      const env = { ...envFor(worker, "dev"), INTERNAL_SERVICE_SECRET: short };
      const error = thrown(() => requireSecrets({ worker, stage: "dev", env }));
      expect(error).toMatchObject({ breaksRule: ["INTERNAL_SERVICE_SECRET"] });
      expect((error as Error).message).toContain("at least 32 characters");
      expect((error as Error).message).not.toContain(short);
      const long = { ...envFor(worker, "dev"), INTERNAL_SERVICE_SECRET: "s3cr3t".padEnd(32, "x") };
      expect(
        Redacted.value(requireSecrets({ worker, stage: "dev", env: long }).INTERNAL_SERVICE_SECRET),
      ).toBe("s3cr3t".padEnd(32, "x"));
    }
  });

  test("OSN_ARC_KID_SECRET equal to INTERNAL_SERVICE_SECRET is refused on dev for each Worker that holds both, naming both, never the value", () => {
    const value = "one-value-set-as-both-secrets-32-chars";
    for (const worker of ["osn-api", "zap-api"] as const) {
      const env = {
        ...envFor(worker, "dev"),
        INTERNAL_SERVICE_SECRET: value,
        OSN_ARC_KID_SECRET: value,
      };
      const error = thrown(() => requireSecrets({ worker, stage: "dev", env }));
      expect(error).toMatchObject({ breaksRule: ["OSN_ARC_KID_SECRET"] });
      expect((error as Error).message).toContain(
        "OSN_ARC_KID_SECRET (must be different from INTERNAL_SERVICE_SECRET)",
      );
      expect((error as Error).message).not.toContain(value);
    }
  });

  test("OSN_ARC_KID_SECRET under 32 characters, or unset, is refused on dev for each Worker that holds it; 32 is taken", () => {
    const short = "s3cr3t".padEnd(31, "x");
    for (const worker of ["osn-api", "zap-api", "cire-api"] as const) {
      const env = { ...envFor(worker, "dev"), OSN_ARC_KID_SECRET: short };
      const error = thrown(() => requireSecrets({ worker, stage: "dev", env }));
      expect(error).toMatchObject({ breaksRule: ["OSN_ARC_KID_SECRET"] });
      expect((error as Error).message).toContain("at least 32 characters");
      expect((error as Error).message).not.toContain(short);
      const long = { ...envFor(worker, "dev"), OSN_ARC_KID_SECRET: "s3cr3t".padEnd(32, "x") };
      expect(
        Redacted.value(requireSecrets({ worker, stage: "dev", env: long }).OSN_ARC_KID_SECRET),
      ).toBe("s3cr3t".padEnd(32, "x"));
      const unset: Record<string, string | undefined> = { ...envFor(worker, "dev") };
      delete unset.OSN_ARC_KID_SECRET;
      expect(thrown(() => requireSecrets({ worker, stage: "dev", env: unset }))).toMatchObject({
        missing: ["OSN_ARC_KID_SECRET"],
      });
    }
  });

  test("one error names every unset, padded and rule-breaking secret together", () => {
    const env: Record<string, string | undefined> = {
      ...envFor("cire-api", "dev"),
      STRIPE_SECRET_KEY: "sk_live_51Hx0placeholder",
      STRIPE_WEBHOOK_SECRET: " whsec_padded",
    };
    delete env.CIRE_OIDC_CLIENT_SECRET;
    const error = thrown(() => requireSecrets({ worker: "cire-api", stage: "dev", env }));
    expect(error).toMatchObject({
      missing: ["CIRE_OIDC_CLIENT_SECRET"],
      malformed: ["STRIPE_WEBHOOK_SECRET"],
      breaksRule: ["STRIPE_SECRET_KEY"],
    });
  });
});

describe("requireSeedValue", () => {
  test("B6: refuses an unset, blank or padded value, naming the variable and never the value", () => {
    for (const value of [undefined, "", "   ", " s3cr3t-seed", "s3cr3t-seed\n"]) {
      const env = { CIRE_OIDC_CLIENT_SECRET: value };
      const error = thrown(() => requireSeedValue(env, "CIRE_OIDC_CLIENT_SECRET"));
      expect(error).toBeInstanceOf(SeedValueError);
      expect((error as Error).message).toContain("CIRE_OIDC_CLIENT_SECRET");
      expect((error as Error).message).not.toContain("s3cr3t-seed");
    }
    expect(
      requireSeedValue({ CIRE_OIDC_CLIENT_SECRET: "s3cr3t-seed" }, "CIRE_OIDC_CLIENT_SECRET"),
    ).toBe("s3cr3t-seed");
  });
});
