import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { watchPurchase } from "../../src/lib/purchase-outcome";

type Answer = string | Error | number | Promise<Response>;

const answered = (status: string) =>
  new Response(JSON.stringify({ purchase: { status, tier: "gold" } }), { status: 200 });

function cireApi(answers: Answer[]) {
  const urls: string[] = [];
  const authFetch = async (url: string) => {
    const answer = answers[Math.min(urls.length, answers.length - 1)]!;
    urls.push(url);
    if (answer instanceof Error) throw answer;
    if (typeof answer === "number") return new Response("{}", { status: answer });
    return typeof answer === "string" ? answered(answer) : answer;
  };
  return { urls, authFetch };
}

function watch(answers: Answer[], stop = new AbortController()) {
  const { urls, authFetch } = cireApi(answers);
  const ended: { outcome?: unknown; refused?: unknown } = {};
  void (async () => {
    try {
      ended.outcome = await watchPurchase(authFetch, "wed_1", "upg_1", stop.signal);
    } catch (error) {
      ended.refused = error;
    }
  })();
  return { urls, stop, ended };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("watchPurchase: what ends the wait", () => {
  it.each(["failed", "expired"])("answers failed for a payment that is %s", async (status) => {
    const { urls, ended } = watch([status]);
    await pass(0);
    expect(ended).toEqual({ outcome: { outcome: "failed" } });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/\/weddings\/wed_1\/upgrade\/purchases\/upg_1$/);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each<[string, Answer]>([
    ["a payment still pending", "pending"],
    ["a mismatch the API may yet settle", "mismatch"],
    ["a purchase not found yet", 404],
    ["a refused read", 500],
    ["a read that never reached the API", new TypeError("Failed to fetch")],
  ])("asks again after %s", async (_name, first) => {
    const { urls, ended } = watch([first, "succeeded"]);
    await pass(499);
    expect(urls).toHaveLength(1);
    expect(ended).toEqual({});
    await pass(1);
    expect(urls).toHaveLength(2);
    expect(ended).toEqual({ outcome: { outcome: "paid", tier: "gold" } });
  });

  it("asks eight times, further and further apart, and answers pending without waiting again", async () => {
    const { urls, ended } = watch(["pending"]);
    await pass(0);
    expect(urls).toHaveLength(1);
    let asked = 1;
    for (const delay of [500, 1_000, 2_000, 4_000, 8_000, 8_000, 8_000]) {
      // oxlint-disable-next-line no-await-in-loop
      await pass(delay - 1);
      expect(urls).toHaveLength(asked);
      expect(ended).toEqual({});
      // oxlint-disable-next-line no-await-in-loop
      await pass(1);
      asked += 1;
      expect(urls).toHaveLength(asked);
    }
    expect(asked).toBe(8);
    expect(ended).toEqual({ outcome: { outcome: "pending" } });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("watchPurchase: a caller that stops", () => {
  it("rejects between two reads, leaves no timer and asks nothing more", async () => {
    const { urls, stop, ended } = watch(["pending", "succeeded"]);
    await pass(0);
    expect(vi.getTimerCount()).toBe(1);

    stop.abort();
    await pass(0);
    expect(ended).toEqual({ refused: stop.signal.reason });
    expect(vi.getTimerCount()).toBe(0);

    await pass(60_000);
    expect(urls).toHaveLength(1);
  });

  it("rejects during a read that has not answered, and drops its answer", async () => {
    let answer!: (res: Response) => void;
    const { urls, stop, ended } = watch([
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
    ]);
    await pass(0);
    expect(urls).toHaveLength(1);

    stop.abort();
    await pass(0);
    expect(ended).toEqual({ refused: stop.signal.reason });

    answer(answered("pending"));
    await pass(60_000);
    expect(ended).toEqual({ refused: stop.signal.reason });
    expect(urls).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects without a read when it had stopped before the call", async () => {
    const stop = new AbortController();
    stop.abort();
    const { urls, ended } = watch(["succeeded"], stop);
    await pass(0);
    expect(ended).toEqual({ refused: stop.signal.reason });
    expect(urls).toHaveLength(0);
  });
});
