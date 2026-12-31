import { describe, expect, it, spyOn } from "bun:test";

import { Effect } from "effect";

import { sendClaimReviewAlert } from "../../src/lib/claim-review-email";
import {
  localResendConfig,
  otherEmailConfig,
  resendEmailConfig,
  workerEmailLayer,
} from "../../src/lib/resend-email";
import { runCire } from "../../src/observability";
import { captureLogs } from "../test-helpers/capture-logs";

describe("resendEmailConfig", () => {
  it("has no transport and no problem without a key", () => {
    expect(resendEmailConfig({}, false)).toEqual({ config: null, problem: null });
    expect(resendEmailConfig({}, true)).toEqual({ config: null, problem: null });
  });

  it("sends from cire's verified sender to Resend itself with a key alone", () => {
    expect(resendEmailConfig({ RESEND_API_KEY: "re_x" }, true)).toEqual({
      config: { apiKey: "re_x", fromAddress: "hello@cireweddings.com" },
      problem: null,
    });
  });

  it("sends from dev's own sender on the dev tier, and from no other's", () => {
    const from = (OSN_ENV: string) =>
      resendEmailConfig({ RESEND_API_KEY: "re_x", OSN_ENV }, true).config?.fromAddress;
    expect(from("dev")).toBe("dev@cireweddings.com");
    expect(from("production")).toBe("hello@cireweddings.com");
  });

  it("carries a loopback override outside a deployed tier", () => {
    expect(
      resendEmailConfig({ RESEND_API_KEY: "re_x", RESEND_API_URL: "http://localhost:4008" }, false),
    ).toEqual({
      config: {
        apiKey: "re_x",
        fromAddress: "hello@cireweddings.com",
        apiUrl: "http://localhost:4008",
      },
      problem: null,
    });
  });

  it("treats a blank override as unset", () => {
    expect(resendEmailConfig({ RESEND_API_KEY: "re_x", RESEND_API_URL: "  " }, true)).toEqual({
      config: { apiKey: "re_x", fromAddress: "hello@cireweddings.com" },
      problem: null,
    });
  });

  it("refuses any override in a deployed tier, leaving no transport", () => {
    const result = resendEmailConfig(
      { RESEND_API_KEY: "re_x", RESEND_API_URL: "http://localhost:4008" },
      true,
    );
    expect(result.config).toBeNull();
    expect(result.problem).toContain("RESEND_API_URL");
    expect(result.problem).toContain("deployed");
    expect(result.problem).not.toContain("localhost:4008");
  });

  it("refuses a non-loopback override in any tier, leaving no transport", () => {
    const result = resendEmailConfig(
      { RESEND_API_KEY: "re_x", RESEND_API_URL: "https://user:hunter2@mail.example.com" },
      false,
    );
    expect(result.config).toBeNull();
    expect(result.problem).toContain("RESEND_API_URL");
    expect(result.problem).not.toContain("hunter2");
    expect(result.problem).not.toContain("mail.example.com");
  });

  it("reports a bad override even without a key", () => {
    const result = resendEmailConfig({ RESEND_API_URL: "https://mail.example.com" }, false);
    expect(result.config).toBeNull();
    expect(result.problem).toContain("RESEND_API_URL");
  });
});

describe("otherEmailConfig", () => {
  const config = { apiKey: "re_x", fromAddress: "hello@cireweddings.com" };

  it("keeps a deployed tier's Resend transport for guest email, unless the tier turns the rest on", () => {
    const given = (CIRE_OTHER_EMAIL_ENABLED?: string) =>
      otherEmailConfig({ CIRE_OTHER_EMAIL_ENABLED }, config, true);
    expect([given(), given(""), given("1"), given("false")]).toEqual([null, null, null, null]);
    expect(given("true")).toEqual(config);
    expect(otherEmailConfig({ CIRE_OTHER_EMAIL_ENABLED: "true" }, null, true)).toBeNull();
  });

  it("gives every email the one transport off a deployed tier", () => {
    expect(otherEmailConfig({}, config, false)).toEqual(config);
  });
});

describe("workerEmailLayer", () => {
  const RECIPIENT = "ops-under-test-7c1e@example.test";
  const sendThrough = (deployed: boolean) =>
    captureLogs(() =>
      runCire(
        sendClaimReviewAlert({
          to: RECIPIENT,
          env: "dev",
          summary: { pending: 1, oldestWaitingDays: 2 },
        }).pipe(Effect.provide(workerEmailLayer(null, deployed))),
      ),
    );

  it("never writes a recipient's address to the logs on a deployed tier with no Resend transport", async () => {
    expect(await sendThrough(true)).not.toContain(RECIPIENT);
  });

  it("shows the recipient on a local run, where the recorder stands in for mail", async () => {
    expect(await sendThrough(false)).toContain(RECIPIENT);
  });

  it("sends through Resend whenever there is a config, on either tier", async () => {
    const posted: string[] = [];
    const spy = spyOn(globalThis, "fetch").mockImplementation(((
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      posted.push(input instanceof Request ? input.url : String(input));
      void init;
      return Promise.resolve(Response.json({ id: "email_test" }));
    }) as typeof fetch);
    try {
      for (const deployed of [true, false]) {
        await runCire(
          sendClaimReviewAlert({
            to: RECIPIENT,
            env: "dev",
            summary: { pending: 1, oldestWaitingDays: 2 },
          }).pipe(
            Effect.provide(
              workerEmailLayer(
                {
                  apiKey: "re_x",
                  fromAddress: "hello@cireweddings.com",
                  apiUrl: "http://localhost:4008",
                },
                deployed,
              ),
            ),
          ),
        );
      }
    } finally {
      spy.mockRestore();
    }
    expect(posted).toEqual(["http://localhost:4008/emails", "http://localhost:4008/emails"]);
  });
});

describe("localResendConfig", () => {
  it("keeps the recorder with a key alone, so a real key never sends real mail from the dev server", () => {
    expect(localResendConfig({ RESEND_API_KEY: "re_live" })).toBeNull();
  });

  it("keeps the recorder with an override alone", () => {
    expect(localResendConfig({ RESEND_API_URL: "http://localhost:4008" })).toBeNull();
  });

  it("sends to the emulator when the key and a loopback override are both set", () => {
    expect(
      localResendConfig({ RESEND_API_KEY: "re_local", RESEND_API_URL: "http://localhost:4008" }),
    ).toEqual({
      apiKey: "re_local",
      fromAddress: "hello@cireweddings.com",
      apiUrl: "http://localhost:4008",
    });
  });

  it("throws on a refused override, naming the variable but not the value", () => {
    let message = "";
    try {
      localResendConfig({
        RESEND_API_KEY: "re_local",
        RESEND_API_URL: "https://user:hunter2@mail.example.com",
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("RESEND_API_URL");
    expect(message).not.toContain("hunter2");
    expect(message).not.toContain("mail.example.com");
  });
});

describe("wrangler.toml", () => {
  it("sets RESEND_API_URL in no tier", async () => {
    const assignments = (await Bun.file(new URL("../../wrangler.toml", import.meta.url)).text())
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("#"))
      .filter((line) => /["']?RESEND_API_URL["']?\s*=/.test(line));
    expect(assignments).toEqual([]);
  });
});
