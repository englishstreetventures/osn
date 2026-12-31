import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createSupportRequests, type SupportTicket } from "../../src/lib/support-requests";

const API = "https://api.test";
const MINUTE = 60_000;

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const authFetch = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>();
const written = vi.fn<(input: string, init: RequestInit) => Promise<Response>>();

const onOtherPerson = vi.fn<() => void>();

const requests = (as: "host" | "vendor" = "host") =>
  createSupportRequests({ as, apiBase: API, authFetch, profile: "usr_anna", onOtherPerson });

const TICKET: SupportTicket = {
  id: "t/1",
  reference: "CS-7K4M2Q",
  status: "answered",
  about: { page: "host/guests/list" },
  createdAt: 1,
  lastMessageAt: 2,
  unread: true,
};

const bodyOf = (call: number): Record<string, unknown> =>
  JSON.parse(String(written.mock.calls[call]![1].body)) as Record<string, unknown>;

let stop: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  vi.stubGlobal("requestIdleCallback", undefined);
  vi.stubGlobal("fetch", written);
  onOtherPerson.mockReset();
  authFetch.mockReset().mockImplementation(async () => answer({ on: true, unread: 0 }));
  written.mockReset().mockImplementation(async () => answer({ id: "t1", reference: "CS-1" }, 201));
});

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("whether Help is open", () => {
  it("is not known until the API has answered, then holds its answer and count", async () => {
    authFetch.mockResolvedValue(answer({ on: true, unread: 2 }));
    const support = requests("vendor");
    expect(support.on()).toBeNull();
    await support.readSummary();
    flush();
    expect([support.on(), support.unread()]).toEqual([true, 2]);
    expect(authFetch.mock.calls).toEqual([[`${API}/api/support?as=vendor`]]);
  });

  it.each([
    ["off", async () => answer({ on: false, unread: 3 })],
    ["a 500", async () => answer({ on: true, unread: 1 }, 500)],
    ["the limiter", async () => answer({ error: "Too many requests" }, 429)],
    ["a created answer", async () => answer({ on: true, unread: 1 }, 201)],
    ["words that are not JSON", async () => new Response("<html>")],
    ["another shape", async () => answer({ on: "yes" })],
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
  ] as const)("reads %s as off, with nothing unread", async (_name, read) => {
    const support = requests();
    await support.readSummary();
    authFetch.mockImplementation(read);
    await support.readSummary();
    flush();
    expect([support.on(), support.unread()]).toEqual([false, 0]);
  });

  it("keeps the newest answer when an older one lands late", async () => {
    let late: (res: Response) => void = () => {};
    authFetch.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    const support = requests();
    const first = support.readSummary();
    authFetch.mockResolvedValueOnce(answer({ on: true, unread: 1 }));
    await support.readSummary();
    late(answer({ on: false, unread: 0 }));
    await first;
    flush();
    expect([support.on(), support.unread()]).toEqual([true, 1]);
  });
});

describe("when it asks", () => {
  const refocus = () => window.dispatchEvent(new Event("focus"));

  it("waits for the page to be idle, or asks at once when Help is the page", () => {
    stop = requests().watch();
    expect(authFetch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);
    expect(authFetch).toHaveBeenCalledTimes(1);
    stop();
    stop = requests().watch({ now: true });
    expect(authFetch).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(2_000);
    expect(authFetch).toHaveBeenCalledTimes(2);
  });

  it("asks again when the window is come back to a minute after, and not before", () => {
    stop = requests().watch({ now: true });
    vi.advanceTimersByTime(MINUTE - 1);
    refocus();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(authFetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    refocus();
    refocus();
    expect(authFetch).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(MINUTE);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(authFetch).toHaveBeenCalledTimes(3);
  });

  const off = async () => answer({ on: false, unread: 0 });

  it("waits 15 minutes after an answer that says support is off", async () => {
    authFetch.mockImplementation(off);
    const support = requests();
    stop = support.watch({ now: true });
    await vi.waitFor(() => expect(support.on()).toBe(false));
    vi.setSystemTime(1_000_000 + 15 * MINUTE - 1);
    refocus();
    expect(authFetch).toHaveBeenCalledTimes(1);
    vi.setSystemTime(1_000_000 + 15 * MINUTE);
    authFetch.mockImplementation(async () => answer({ on: true, unread: 0 }));
    refocus();
    expect(authFetch).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(support.on()).toBe(true));
    vi.setSystemTime(1_000_000 + 16 * MINUTE);
    refocus();
    expect(authFetch).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["a fault that hides Help", async () => answer({ on: false, unread: 0, failed: true })],
    ["a 503 that says off", async () => answer({ on: false }, 503)],
    ["another shape", async () => answer({})],
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
  ] as const)("asks again a minute after %s", async (_name, call) => {
    authFetch.mockImplementation(call);
    const support = requests();
    stop = support.watch({ now: true });
    await vi.waitFor(() => expect(support.on()).toBe(false));
    vi.setSystemTime(1_000_000 + MINUTE);
    refocus();
    expect(authFetch).toHaveBeenCalledTimes(2);
  });

  it("asks nothing while a message waits on a sign-in, and again once it is sent", async () => {
    const support = requests();
    stop = support.watch({ now: true });
    const message = { text: "Half a thought", replyTo: undefined, about: undefined };
    written.mockResolvedValueOnce(answer({ error: "unauthorised" }, 401));
    await support.send(message);
    expect(support.signedOut()).toBe(true);
    vi.advanceTimersByTime(MINUTE);
    written.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await support.send(message);
    refocus();
    expect(authFetch).toHaveBeenCalledTimes(1);
    await support.send(message);
    expect(support.signedOut()).toBe(false);
    refocus();
    expect(authFetch).toHaveBeenCalledTimes(2);
  });

  it("asks nothing for a hidden page, on a timer, or once stopped", () => {
    stop = requests().watch({ now: true });
    vi.advanceTimersByTime(MINUTE * 5);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(authFetch).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
    stop();
    refocus();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(authFetch).toHaveBeenCalledTimes(1);
  });

  it("asks nothing when stopped before the page was idle", () => {
    requests().watch()();
    vi.advanceTimersByTime(5_000);
    expect(authFetch).not.toHaveBeenCalled();
  });
});

describe("sending", () => {
  const MESSAGE = {
    text: "The import stopped.",
    replyTo: undefined,
    about: { page: "host/guests/edit", weddingId: "wed_1", reason: "plan_full" },
  } as const;

  it("sends what the person wrote, what it is about, and the session", async () => {
    const support = requests();
    expect(await support.send({ ...MESSAGE, replyTo: "a@b.test" })).toEqual({
      ok: true,
      reference: "CS-1",
    });
    const [url, init] = written.mock.calls[0]!;
    expect(url).toBe(`${API}/api/support/tickets`);
    expect(init).toMatchObject({ method: "POST", credentials: "include" });
    expect(bodyOf(0)).toEqual({
      as: "host",
      sendKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      text: "The import stopped.",
      replyTo: "a@b.test",
      page: "host/guests/edit",
      weddingId: "wed_1",
      reason: "plan_full",
      expectedProfile: "usr_anna",
    });
  });

  it.each(["host", "vendor"] as const)(
    "names only Help itself when what it is about is left out: %s",
    async (as) => {
      await requests(as).send({ ...MESSAGE, about: undefined });
      expect(bodyOf(0)).toEqual({
        as,
        sendKey: expect.any(String),
        text: "The import stopped.",
        page: `${as}/help`,
        expectedProfile: "usr_anna",
      });
    },
  );

  const LOST = [
    ["no answer comes", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["cire-api is unavailable", async () => answer({ error: "support_unavailable" }, 503)],
    ["cire-api fails", async () => answer({}, 500)],
    ["the answer is no JSON", async () => new Response("<html>", { status: 201 })],
    ["the answer has no reference", async () => answer({ id: "t1" }, 201)],
    ["the day's limit is reached", async () => answer({ error: "too_many" }, 429)],
  ] as const;

  it.each(LOST)("sends a message again under its key when %s", async (_when, call) => {
    const support = requests();
    written.mockImplementationOnce(call);
    expect((await support.send(MESSAGE)).ok).toBe(false);
    expect((await support.send({ ...MESSAGE, about: { ...MESSAGE.about } })).ok).toBe(true);
    expect(bodyOf(1)).toEqual(bodyOf(0));
  });

  it.each([
    ["the words", { text: "Other words" }],
    ["the address", { replyTo: "a@b.test" }],
    ["what it is about", { about: undefined }],
    ["the page", { about: { ...MESSAGE.about, page: "host/guests/list" } }],
    ["the wedding", { about: { ...MESSAGE.about, weddingId: "wed_2" } }],
    ["the organisation", { about: { ...MESSAGE.about, orgId: "org_2" } }],
    ["the reason", { about: { ...MESSAGE.about, reason: undefined } }],
  ])("makes a new key when only %s changes", async (_what, change) => {
    const support = requests();
    written.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await support.send(MESSAGE);
    await support.send({ ...MESSAGE, ...change });
    expect(bodyOf(1)["sendKey"]).not.toBe(bodyOf(0)["sendKey"]);
  });

  it("makes a new key for the same message once it is sent", async () => {
    const support = requests();
    await support.send(MESSAGE);
    await support.send(MESSAGE);
    expect(bodyOf(1)["sendKey"]).not.toBe(bodyOf(0)["sendKey"]);
  });

  it.each([
    [429, "too_many", "too_many"],
    [429, "Too many requests", "failed"],
    [404, "support_off", "off"],
    [404, "wedding_not_found", "failed"],
    [403, "session_required", "signed_out"],
    [403, "forbidden", "failed"],
    [401, "unauthorised", "signed_out"],
    [400, "bad_request", "failed"],
    [413, "payload_too_large", "failed"],
    [503, "support_unavailable", "failed"],
    [500, undefined, "failed"],
    [409, "ticket_full", "failed"],
  ])("reads a %i %s as %s", async (status, error, reason) => {
    written.mockResolvedValue(answer({ error }, status));
    expect(await requests().send(MESSAGE)).toEqual({ ok: false, reason });
  });

  it.each([
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a page in place of JSON", async () => new Response("<html>", { status: 201 })],
    ["an answer with no reference", async () => answer({ id: "t1" }, 201)],
  ] as const)("reads %s as failed", async (_name, call) => {
    written.mockImplementation(call);
    expect(await requests().send(MESSAGE)).toEqual({ ok: false, reason: "failed" });
  });

  it("counts what it opens, for a page that shows the list, and reads nothing itself", async () => {
    const support = requests();
    await support.readTickets();
    written.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await support.send(MESSAGE);
    flush();
    expect(support.sent()).toBe(0);
    await support.send(MESSAGE);
    flush();
    expect(support.sent()).toBe(1);
    expect(authFetch).toHaveBeenCalledTimes(1);
  });
});

describe("a session that is another person's", () => {
  const other = async () => answer({ error: "other_profile" }, 401);

  it.each([
    [
      "send",
      (support: ReturnType<typeof requests>) =>
        support.send({ text: "A", replyTo: undefined, about: undefined }),
    ],
    ["writeAgain", (support: ReturnType<typeof requests>) => support.writeAgain("t1", "A")],
    ["close", (support: ReturnType<typeof requests>) => support.close("t1")],
  ] as const)("drops all it holds and says so, on %s", async (_name, act) => {
    const support = requests();
    authFetch.mockImplementation(async () => answer({ on: true, unread: 2, tickets: [TICKET] }));
    await support.readSummary();
    await support.readTickets();
    let late: (res: Response) => void = () => {};
    authFetch.mockImplementation(() => new Promise((resolve) => (late = resolve)));
    const reading = support.readTickets();
    written.mockImplementation(other);
    expect(await act(support)).toEqual({ ok: false, reason: "signed_out" });
    expect(onOtherPerson).toHaveBeenCalledTimes(1);
    late(answer({ tickets: [TICKET] }));
    await reading;
    flush();
    expect([support.on(), support.unread(), support.tickets()]).toEqual([null, 0, null]);
    expect(bodyOf(0)["expectedProfile"]).toBe("usr_anna");
  });

  it("is not any other refusal", async () => {
    written.mockImplementation(async () => answer({ error: "unauthorised" }, 401));
    await requests().close("t1");
    expect(onOtherPerson).not.toHaveBeenCalled();
  });
});

describe("the list and one request", () => {
  it("reads the list, and says when it could not", async () => {
    const support = requests();
    authFetch.mockResolvedValue(answer({ tickets: [TICKET] }));
    expect(await support.readTickets()).toBe(true);
    flush();
    expect(support.tickets()).toEqual([TICKET]);
    authFetch.mockResolvedValue(answer({ error: "support_unavailable" }, 503));
    expect(await support.readTickets()).toBe(false);
    authFetch.mockResolvedValue(answer({ tickets: "none" }));
    expect(await support.readTickets()).toBe(false);
    authFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await support.readTickets()).toBe(false);
    flush();
    expect(support.tickets()).toEqual([TICKET]);
  });

  it("keeps the newest list when an older one lands late", async () => {
    const support = requests();
    let late: (res: Response) => void = () => {};
    authFetch.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    const first = support.readTickets();
    authFetch.mockResolvedValueOnce(answer({ tickets: [TICKET] }));
    await support.readTickets();
    late(answer({ tickets: [] }));
    expect(await first).toBeNull();
    flush();
    expect(support.tickets()).toEqual([TICKET]);
  });

  it("marks a request read once it is opened, and asks for the count again", async () => {
    const support = requests();
    const other = { ...TICKET, id: "t2" };
    authFetch.mockResolvedValueOnce(answer({ tickets: [TICKET, other] }));
    await support.readTickets();
    authFetch.mockResolvedValueOnce(answer({ on: true, unread: 2 }));
    await support.readSummary();
    const { unread: _unread, ...ticket } = TICKET;
    authFetch.mockResolvedValueOnce(answer({ ticket, messages: [] }));
    authFetch.mockResolvedValueOnce(answer({ on: true, unread: 1 }));
    expect(await support.readTicket(TICKET.id)).toEqual({ ok: true, ticket, messages: [] });
    await vi.waitFor(() => {
      flush();
      expect(support.unread()).toBe(1);
    });
    expect(support.tickets()?.map(({ unread }) => unread)).toEqual([false, true]);
    expect(authFetch.mock.calls.map(([url]) => url)).toEqual([
      `${API}/api/support/tickets?as=host`,
      `${API}/api/support?as=host`,
      `${API}/api/support/tickets/t%2F1`,
      `${API}/api/support?as=host`,
    ]);
  });

  it("asks for the count again only where one may stand: unread, or on its way", async () => {
    const { unread: _unread, ...ticket } = TICKET;
    const support = requests();
    await support.readSummary();
    authFetch.mockImplementation(async () => answer({ ticket, messages: [] }));
    await support.readTicket(TICKET.id);
    expect(authFetch).toHaveBeenCalledTimes(2);

    let late: (res: Response) => void = () => {};
    authFetch.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    const first = support.readSummary();
    authFetch.mockImplementation(async (input) =>
      answer(input.includes("?as=") ? { on: true, unread: 0 } : { ticket, messages: [] }),
    );
    await support.readTicket(TICKET.id);
    expect(authFetch).toHaveBeenCalledTimes(5);
    late(answer({ on: true, unread: 1 }));
    await first;
    flush();
    expect(support.unread()).toBe(0);
  });

  it.each([
    ["one that is not theirs", async () => answer({ error: "not_found" }, 404), "not_found"],
    ["support closed", async () => answer({ error: "support_off" }, 404), "failed"],
    ["a Worker that failed", async () => answer({ error: "x" }, 503), "failed"],
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch")), "failed"],
    ["another shape", async () => answer({ ticket: null }), "failed"],
  ] as const)("reads %s apart", async (_name, call, reason) => {
    authFetch.mockImplementation(call);
    expect(await requests().readTicket("t1")).toEqual({ ok: false, reason });
    expect(authFetch).toHaveBeenCalledTimes(1);
  });

  it.each([".", ".."])("asks the API nothing for %s, which would climb its path", async (id) => {
    expect(await requests().readTicket(id)).toEqual({ ok: false, reason: "not_found" });
    expect(authFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["no answer came", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["cire-api was unavailable", async () => answer({ error: "support_unavailable" }, 503)],
  ] as const)("writes again under a key of that request, kept while %s", async (_when, call) => {
    const support = requests();
    written.mockImplementationOnce(call);
    expect(await support.writeAgain("t/1", "Still broken")).toEqual({
      ok: false,
      reason: "failed",
    });
    written.mockImplementation(async () => answer({ ok: true }));
    await support.send({ text: "Still broken", replyTo: undefined, about: undefined });
    expect(await support.writeAgain("t/1", "Still broken")).toEqual({ ok: true });
    await support.writeAgain("t2", "Still broken");
    expect(written.mock.calls[0]![0]).toBe(`${API}/api/support/tickets/t%2F1/messages`);
    expect(written.mock.calls[0]![1]).toMatchObject({ method: "POST", credentials: "include" });
    expect(bodyOf(0)).toEqual({
      sendKey: expect.any(String),
      text: "Still broken",
      expectedProfile: "usr_anna",
    });
    expect(bodyOf(2)["sendKey"]).toBe(bodyOf(0)["sendKey"]);
    expect(bodyOf(3)["sendKey"]).not.toBe(bodyOf(0)["sendKey"]);
  });

  it("writes again under a new key for other words, and for the same words once sent", async () => {
    const support = requests();
    written.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await support.writeAgain("t1", "Still broken");
    written.mockImplementation(async () => answer({ ok: true }));
    await support.writeAgain("t1", "Still broken, on my phone too");
    await support.writeAgain("t1", "Still broken, on my phone too");
    expect(new Set([0, 1, 2].map((call) => bodyOf(call)["sendKey"])).size).toBe(3);
  });

  it("says when a request is full, and when it is not there", async () => {
    written.mockResolvedValueOnce(answer({ error: "ticket_full" }, 409));
    expect(await requests().writeAgain("t1", "a")).toEqual({ ok: false, reason: "ticket_full" });
    written.mockResolvedValueOnce(answer({ error: "not_found" }, 404));
    expect(await requests().writeAgain("t1", "a")).toEqual({ ok: false, reason: "failed" });
  });

  it.each([
    [async () => answer({ ok: true }), { ok: true }],
    [async () => answer({ error: "support_off" }, 404), { ok: false, reason: "off" }],
    [async () => answer({ error: "unauthorised" }, 401), { ok: false, reason: "signed_out" }],
    [async () => answer({ error: "too_many" }, 429), { ok: false, reason: "failed" }],
    [() => Promise.reject(new TypeError("Failed to fetch")), { ok: false, reason: "failed" }],
  ] as const)("closes a request, or says why not", async (call, outcome) => {
    written.mockImplementation(call);
    expect(await requests().close("t/1")).toEqual(outcome);
    expect(written.mock.calls[0]![0]).toBe(`${API}/api/support/tickets/t%2F1/close`);
    expect(written.mock.calls[0]![1]).toMatchObject({ method: "POST", credentials: "include" });
    expect(bodyOf(0)).toEqual({ expectedProfile: "usr_anna" });
  });
});
