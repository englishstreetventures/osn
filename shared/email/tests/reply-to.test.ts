import { Effect, Layer, Result } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeCloudflareEmailLive } from "../src/cloudflare";
import { makeLogEmailLive } from "../src/log";
import { makeResendEmailLive } from "../src/resend";
import { EmailError, EmailService, type SendEmailInput } from "../src/service";

/**
 * `replyTo` on a send: the address a recipient's Reply goes to. cire's
 * email-only enquiry sets it to the couple's address, so a vendor who answers
 * the mail reaches the couple rather than Cire's sender.
 */

let bodies: unknown[] = [];

beforeEach(() => {
  bodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ id: "email-id", data: [] }), { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const enquiry = (replyTo?: string): SendEmailInput => ({
  template: "enquiry-new",
  to: "vendor@vendor.example",
  ...(replyTo === undefined ? {} : { replyTo }),
  data: {
    emailOnly: true,
    vendorName: "Bloom Co",
    weddingName: "Sam & Alex",
    message: "Are you free?",
    coupleEmail: "sam@couple.example",
  },
});

const resend = () => makeResendEmailLive({ apiKey: "re_test_key", fromAddress: "hi@cire.test" });
const cloudflare = () =>
  makeCloudflareEmailLive({ accountId: "acc", apiToken: "tok", fromAddress: "hi@cire.test" });

const send = (layer: Layer.Layer<EmailService>, input: SendEmailInput) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const email = yield* EmailService;
      return yield* Effect.result(email.send(input));
    }).pipe(Effect.provide(layer)),
  );

describe("reply-to", () => {
  it("Resend sends reply_to when a send names one, and leaves it out otherwise", async () => {
    await send(resend(), enquiry("sam@couple.example"));
    await send(resend(), enquiry());
    expect(bodies[0]).toMatchObject({ reply_to: "sam@couple.example" });
    expect(bodies[1]).not.toHaveProperty("reply_to");
  });

  it("Resend's batch carries each email's reply_to", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const email = yield* EmailService;
        yield* email.sendBatch!([enquiry("sam@couple.example"), enquiry()]);
      }).pipe(Effect.provide(resend())),
    );
    const [batch] = bodies as Array<Array<Record<string, unknown>>>;
    expect(batch![0]).toMatchObject({ reply_to: "sam@couple.example" });
    expect(batch![1]).not.toHaveProperty("reply_to");
  });

  it("Cloudflare sends reply_to as a string when a send names one, and leaves it out otherwise", async () => {
    await send(cloudflare(), enquiry("sam@couple.example"));
    await send(cloudflare(), enquiry());
    expect(bodies[0]).toMatchObject({ reply_to: "sam@couple.example" });
    expect(bodies[1]).not.toHaveProperty("reply_to");
  });

  it("the log transport records the reply-to address", async () => {
    const log = makeLogEmailLive();
    await send(log.layer, enquiry("sam@couple.example"));
    await send(log.layer, enquiry());
    expect(log.recorded().map((sent) => sent.replyTo)).toEqual(["sam@couple.example", undefined]);
  });

  it.each([
    ["a line break", "sam@couple.example\r\nBcc: x@evil.example"],
    ["a second address", "sam@couple.example, x@evil.example"],
    ["no @", "sam.couple.example"],
    ["nothing", ""],
    ["a control character", "sam\u0000@couple.example"],
    ["a format character", "sam\u200b@couple.example"],
    ["a display name", "Couple <sam@couple.example>"],
    ["a semicolon list", "sam@couple.example; x@evil.example"],
    ["a second @", "sam@couple@evil.example"],
    ["a trailing space", "sam@couple.example "],
  ])("refuses a reply-to holding %s before any request", async (_label, replyTo) => {
    const log = makeLogEmailLive();
    for (const layer of [resend(), cloudflare(), log.layer]) {
      const result = await send(layer, enquiry(replyTo));
      const failure = Result.isFailure(result) ? result.failure : null;
      expect(failure).toBeInstanceOf(EmailError);
      expect(failure?.reason).toBe("render_failed");
    }
    // Resend's batch has its own copy of the check: one bad address fails the
    // whole batch, and nothing is sent.
    const batch = await Effect.runPromise(
      Effect.gen(function* () {
        const email = yield* EmailService;
        return yield* Effect.result(
          email.sendBatch!([enquiry("sam@couple.example"), enquiry(replyTo)]),
        );
      }).pipe(Effect.provide(resend())),
    );
    const batchFailure = Result.isFailure(batch) ? batch.failure : null;
    expect(batchFailure).toBeInstanceOf(EmailError);
    expect(batchFailure?.reason).toBe("render_failed");
    expect(bodies).toEqual([]);
    expect(log.recorded()).toEqual([]);
  });

  it("accepts an address with a plus tag and a subdomain", async () => {
    await send(resend(), enquiry("sam+cire@mail.couple.example"));
    expect(bodies[0]).toMatchObject({ reply_to: "sam+cire@mail.couple.example" });
  });
});
