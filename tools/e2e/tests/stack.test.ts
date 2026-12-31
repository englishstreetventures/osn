import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { STATE_DIR } from "../src/config";
import { API_COMMAND, appSpecs, baseEnv, CLOCK_MODULE, INHERITED_ENV } from "../src/stack";

const REPO_ROOT = join(import.meta.dirname, "..", "..", "..");

describe("baseEnv", () => {
  const shell = {
    PATH: "/usr/bin",
    HOME: "/home/dev",
    OSN_DATABASE_URL: "/home/dev/osn.db",
    OSN_ENV: "production",
    NODE_ENV: "test",
    CLAUDECODE: "1",
    TURNSTILE_SECRET_KEY: "real-secret",
    DEV_LOGIN_SECRET: "x",
  };

  test("passes only allowlisted shell variables through", () => {
    const env = baseEnv(shell, 0);
    const harnessKeys = Object.keys(baseEnv({}, 0));
    for (const key of Object.keys(env)) {
      expect([...INHERITED_ENV, ...harnessKeys]).toContain(key);
    }
    expect(env["PATH"]).toBe("/usr/bin");
    for (const leaked of [
      "OSN_DATABASE_URL",
      "OSN_ENV",
      "NODE_ENV",
      "CLAUDECODE",
      "DEV_LOGIN_SECRET",
    ]) {
      expect(env).not.toHaveProperty(leaked);
    }
  });

  test("blanks every CAPTCHA key, overriding the shell", () => {
    const env = baseEnv(shell, 0);
    expect(env["TURNSTILE_SECRET_KEY"]).toBe("");
    expect(env["VITE_TURNSTILE_SITEKEY"]).toBe("");
    expect(env["PUBLIC_TURNSTILE_SITEKEY"]).toBe("");
  });
});

describe("the visit count", () => {
  test("has no token in any app, whatever the shell holds", () => {
    const env = baseEnv({ PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN: "real-token" }, 0);
    expect(env["PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN"]).toBe("");
    for (const spec of appSpecs()) {
      expect(spec.env, spec.name).not.toHaveProperty("PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN");
    }
  });
});

describe("appSpecs in Stripe test mode", () => {
  const secretKey = ["sk", "test", "4eC39HqLyjWDarjtT1zdp7dc"].join("_");
  const webhookSecret = ["whsec", "listenSessionValue"].join("_");
  const specs = appSpecs(undefined, { secretKey, webhookSecret });
  const byName = Object.fromEntries(specs.map((s) => [s.name, s.env]));

  test("cire-api holds the test key and the listen secret, and sends nothing to the stand-in", () => {
    const cire = byName["cireApi"] ?? {};
    expect(cire["STRIPE_SECRET_KEY"]).toBe(secretKey);
    expect(cire["STRIPE_WEBHOOK_SECRET"]).toBe(webhookSecret);
    for (const unset of ["STRIPE_API_URL", "STRIPE_CONNECT_URL", "STRIPE_CONNECT_CLIENT_ID"]) {
      expect(cire, unset).not.toHaveProperty(unset);
    }
  });

  test("no other app is given the key or the secret", () => {
    for (const spec of specs.filter((s) => s.name !== "cireApi")) {
      const values = Object.values(spec.env).join("\n");
      expect(values, spec.name).not.toContain(secretKey);
      expect(values, spec.name).not.toContain(webhookSecret);
    }
    expect(byName["cireApiKeyOnly"]?.["STRIPE_API_URL"]).toBe("http://localhost:4591");
  });

  test("a child's environment drops the key from the launcher's own", () => {
    const env = baseEnv({ PATH: "/usr/bin", STRIPE_TEST_SECRET_KEY: secretKey }, 0);
    expect(Object.values(env).join("\n")).not.toContain(secretKey);
  });
});

describe("appSpecs", () => {
  test("the billing Worker listens on loopback alone, off the suite clock its Stripe and workerd cannot share", () => {
    const billing = appSpecs().find((s) => s.name === "billing");
    expect(billing?.env["BILLING_LOCAL_HOST"]).toBe("127.0.0.1");
    expect(billing?.command).not.toContain(CLOCK_MODULE);
    expect(billing?.command).toContain("--no-env-file");
  });

  test("the support Worker runs off the suite clock its workerd cannot share, with a database of the run's own", () => {
    const support = appSpecs().find((s) => s.name === "support");
    expect(support?.env["SUPPORT_LOCAL_STATE"]).toBe(resolve(STATE_DIR, "support"));
    expect(support?.command).not.toContain(CLOCK_MODULE);
    expect(support?.command).toContain("--no-env-file");
  });

  test("cire-api and osn-api reach the support Worker, and cire-api alone opens Help", () => {
    const byName = Object.fromEntries(appSpecs().map((s) => [s.name, s.env]));
    const support = `http://localhost:${byName["support"]?.["SUPPORT_LOCAL_PORT"]}`;
    expect(byName["cireApi"]?.["SUPPORT_HTTP_URL"]).toBe(support);
    expect(byName["cireApi"]?.["SUPPORT_OPEN"]).toBe("true");
    expect(byName["osnApi"]?.["SUPPORT_HTTP_URL"]).toBe(support);
    expect(byName["cireApiKeyOnly"]?.["SUPPORT_OPEN"]).toBeUndefined();
  });

  test("cire-api sells wedding upgrades, and the billing Worker posts each purchase change to it", () => {
    const byName = Object.fromEntries(appSpecs().map((s) => [s.name, s.env]));
    expect(byName["cireApi"]?.["WEDDING_UPGRADES_ENABLED"]).toBe("true");
    expect(byName["cireApi"]?.["STRIPE_UPGRADE_PRICE_GOLD"]).toBeUndefined();
    expect(byName["billing"]?.["BILLING_EVENTS_URL"]).toBe(
      `http://127.0.0.1:${new URL(byName["cireApi"]?.["CIRE_API_ORIGIN"] ?? "").port}`,
    );
  });

  test("every frontend is told its API origin, so no .env file can redirect it", () => {
    const byName = Object.fromEntries(appSpecs().map((s) => [s.name, s.env]));
    expect(byName["musubi"]?.["VITE_OSN_ISSUER_URL"]).toBe("http://localhost:4000");
    expect(byName["pulseWeb"]?.["VITE_API_URL"]).toBe("http://localhost:3001");
    expect(byName["cireInvites"]?.["PUBLIC_API_URL"]).toBe("http://localhost:8787");
    expect(byName["cireHost"]?.["PUBLIC_CIRE_API_URL"]).toBe("http://localhost:8787");
    expect(byName["cireVendor"]?.["PUBLIC_CIRE_API_URL"]).toBe("http://localhost:8787");
    expect(byName["cireVendor"]?.["PUBLIC_OSN_ACCOUNT_URL"]).toBe("http://localhost:1422");
  });

  test("osn-api comes up before pulse-api, which registers its key with it at boot", () => {
    const order = appSpecs().map((s) => s.name);
    expect(order.indexOf("osnApi")).toBeLessThan(order.indexOf("pulseApi"));
  });

  test("Musubi is the first allowed origin, where osn-api sends an /authorize that needs the user", () => {
    const osn = appSpecs().find((s) => s.name === "osnApi");
    expect(osn?.env["OSN_ORIGIN"]?.split(",")[0]).toBe("http://localhost:1422");
  });

  test("every API the stack starts is told to listen on loopback alone", () => {
    const hostnameVariable: Readonly<Record<string, string>> = {
      "osn/api": "OSN_LOCAL_HOSTNAME",
      "pulse/api": "PULSE_LOCAL_HOSTNAME",
      "cire/api": "CIRE_LOCAL_HOSTNAME",
    };
    const apis = appSpecs().filter((s) => s.command === API_COMMAND);
    expect(apis.map((s) => s.name).toSorted()).toEqual([
      "cireApi",
      "cireApiKeyOnly",
      "osnApi",
      "osnApiEvt",
      "pulseApi",
    ]);
    for (const spec of apis) {
      const variable = hostnameVariable[spec.dir];
      expect(variable, `${spec.dir} has a hostname variable`).toBeDefined();
      expect(spec.env[variable ?? ""], `${spec.name} ${variable}`).toBe("127.0.0.1");
      const code = readFileSync(join(REPO_ROOT, spec.dir, "src", "local.ts"), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      expect(
        new RegExp(`\\bprocess\\.env\\.${variable}\\b`).test(code),
        `${spec.dir}/src/local.ts reads ${variable}`,
      ).toBe(true);
    }
  });
});
