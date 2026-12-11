import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";

import type { OutboxEntry } from "../../src/local";
import type { LocalBilling } from "../../src/runner";
import { bootLocalBilling, pollUntil, removeStateDirs } from "./support/boot";

interface Received {
  readonly id: string;
  readonly attempts: number;
  readonly body: unknown;
}

setDefaultTimeout(60_000);

const received: Received[] = [];
const redirected: string[] = [];
let answers = [500, 200];
let consumer: ReturnType<typeof Bun.serve>;
let elsewhere: ReturnType<typeof Bun.serve>;
let billing: LocalBilling;

beforeAll(async () => {
  elsewhere = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      redirected.push(await request.text());
      return new Response(null, { status: 200 });
    },
  });
  consumer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      received.push((await request.json()) as Received);
      const [status = 200, ...rest] = answers;
      answers = rest;
      const location = status >= 300 && status < 400 ? `http://127.0.0.1:${elsewhere.port}/` : null;
      return new Response(null, { status, headers: location === null ? {} : { location } });
    },
  });
  billing = await bootLocalBilling({ BILLING_EVENTS_URL: `http://127.0.0.1:${consumer.port}` });
});

afterAll(async () => {
  await billing?.stop();
  await consumer?.stop(true);
  await elsewhere?.stop(true);
  removeStateDirs();
});

test("a purchase change the consumer answers 500 then 200 is delivered twice, and the outbox records both deliveries, attempts 1 and 2", async () => {
  const queue = await billing.miniflare.getQueueProducer("BILLING_EVENTS", "billing");
  await queue.send({ reference: "upg_sink_1", status: "paid" });

  const events = await pollUntil(
    async () =>
      (await (await fetch(`${billing.url}/__local/events`)).json()) as readonly OutboxEntry[],
    (entries) => entries.length >= 2,
  );

  expect(received.map((r) => ({ attempts: r.attempts, body: r.body }))).toEqual([
    { attempts: 1, body: { reference: "upg_sink_1", status: "paid" } },
    { attempts: 2, body: { reference: "upg_sink_1", status: "paid" } },
  ]);
  expect(received[0]?.id).toBe(received[1]?.id ?? "");
  expect(events.map(({ id: _id, ...entry }) => entry)).toEqual([
    { attempt: 1, reference: "upg_sink_1", status: "paid", answer: 500 },
    { attempt: 2, reference: "upg_sink_1", status: "paid", answer: 200 },
  ]);
  expect(events[0]?.id).toBe(received[0]?.id ?? "");
});

test("a purchase change the consumer answers 307 is not sent where the redirect points: the outbox records the 307 and the change is retried", async () => {
  received.length = 0;
  answers = [307, 200];
  const queue = await billing.miniflare.getQueueProducer("BILLING_EVENTS", "billing");
  await queue.send({ reference: "upg_sink_redirect", status: "paid" });

  const events = await pollUntil(
    async () =>
      (
        (await (await fetch(`${billing.url}/__local/events`)).json()) as readonly OutboxEntry[]
      ).filter((entry) => entry.reference === "upg_sink_redirect"),
    (entries) => entries.length >= 2,
  );

  expect(redirected).toEqual([]);
  expect(received.map((r) => r.attempts)).toEqual([1, 2]);
  expect(events.map(({ attempt, answer }) => ({ attempt, answer }))).toEqual([
    { attempt: 1, answer: 307 },
    { attempt: 2, answer: 200 },
  ]);
});
