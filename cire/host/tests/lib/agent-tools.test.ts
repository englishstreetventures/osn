import { AuthExpiredError } from "@shared/rp-auth";
import { createRoot, createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAgentTools } from "../../src/lib/agent-tools";
import { DEFAULT_MODULE, defaultSub, serializeRoute } from "../../src/lib/dashboard-route";
import type { WeddingRole } from "../../src/lib/wedding-roles";
import {
  answerFor,
  EVENTS,
  EXPECTED,
  GUESTS,
  HOUSEHOLDS,
  json,
  RSVPS,
  TASKS,
  toolRoute,
  WEDDING,
  WITHHELD,
} from "../test-support/agent-tool-answers";

type ToolName = keyof typeof EXPECTED;
type Seat = { id: string; role: WeddingRole } | null;

const NAMES = Object.keys(EXPECTED) as ToolName[];
const ROUTES_OF = {
  cire_list_guests: ["/guests", "/events"],
  cire_list_replies: ["/rsvps", "/households"],
  cire_list_tasks: ["/tasks"],
} satisfies Record<ToolName, string[]>;

function registry() {
  const tools = new Map<string, WebMCP.ModelContextTool>();
  const registerTool = vi.fn(
    async (tool: WebMCP.ModelContextTool, options?: WebMCP.ModelContextRegisterToolOptions) => {
      if (tools.has(tool.name)) throw new DOMException("Duplicate tool name", "InvalidStateError");
      tools.set(tool.name, tool);
      options?.signal?.addEventListener("abort", () => tools.delete(tool.name));
    },
  );
  return { tools, registerTool };
}

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((settle) => (resolve = settle));
  return { promise, resolve: () => resolve() };
}

const place = (on: object, value: unknown) =>
  Object.defineProperty(on, "modelContext", { configurable: true, value });

const authFetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const requested = () => authFetch.mock.calls.map(([url]) => toolRoute(url));

let page: ReturnType<typeof registry>;
let dispose: (() => void) | undefined;

function open(first: Seat = { id: "wed_a", role: "owner" }) {
  const [wedding, setWedding] = createSignal<Seat>(first);
  const close = createRoot((done) => {
    dispose = done;
    const named = () => {
      const seat = wedding();
      return seat && { ...seat, displayName: WEDDING };
    };
    return createAgentTools({ wedding: named, authFetch });
  });
  flush();
  return {
    close,
    setWedding: (next: Seat) => {
      setWedding(() => next);
      flush();
    },
  };
}

const call = async (
  tool: WebMCP.ModelContextTool | undefined,
  input: Record<string, unknown> = { weddingId: "wed_a" },
  signal = new AbortController().signal,
) => tool!.execute(input, { signal });

const propertiesOf = (name: ToolName) =>
  (page.tools.get(name)!.inputSchema as { properties: Record<string, { description: string }> })
    .properties;

const callNamed = (name: ToolName, input?: Record<string, unknown>, signal?: AbortSignal) =>
  call(page.tools.get(name), input, signal);

beforeEach(() => {
  page = registry();
  place(document, page);
  authFetch.mockImplementation(async (url) => answerFor(url));
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.useRealTimers();
  authFetch.mockReset();
  Reflect.deleteProperty(document, "modelContext");
  Reflect.deleteProperty(navigator, "modelContext");
});

describe("what a tool answers", () => {
  it.each(NAMES)("%s gives the listed fields of its route, and nothing else", async (name) => {
    open();
    const answer = await callNamed(name);
    expect(answer).toEqual(EXPECTED[name]);
    const text = JSON.stringify(answer);
    for (const withheld of WITHHELD) expect(text).not.toContain(withheld);
    expect(requested()).toEqual(ROUTES_OF[name]);
  });

  it("drops a field no one has heard of, on every row of every route", async () => {
    const tag = <T extends object>(row: T) => ({ ...row, passport: "SECRET-1" });
    const tagged: Record<string, unknown> = {
      "/guests": GUESTS.map(tag),
      "/households": HOUSEHOLDS.map(tag),
      "/events": EVENTS.map(tag),
      "/rsvps": tag({
        events: RSVPS.events.map((event) =>
          tag({ ...event, guests: event.guests.map(tag), unresponded: event.unresponded.map(tag) }),
        ),
      }),
      "/tasks": tag({ ...TASKS, tasks: TASKS.tasks.map(tag) }),
    };
    authFetch.mockImplementation(async (url) => json(tagged[toolRoute(url)!]));
    open();
    for (const name of NAMES) expect(await callNamed(name)).toEqual(EXPECTED[name]);
  });

  it("answers null for a listed field that turns into something holding a secret", async () => {
    const secret = { email: "ada@example.com" };
    const odd: Record<string, unknown> = {
      "/guests": [
        {
          familyId: "fam_1",
          familyName: secret,
          firstName: secret,
          lastName: [secret],
          events: secret,
        },
      ],
      "/households": [{ publicId: "SMITH-IVY-QM42", deactivatedAt: secret }],
      "/events": [],
      "/rsvps": {
        events: [
          {
            name: secret,
            invited: secret,
            attending: "SECRET-1",
            declined: secret,
            maybe: secret,
            guests: [
              {
                familyCode: "SMITH-IVY-QM42",
                familyName: secret,
                firstName: secret,
                lastName: secret,
                status: "SECRET-1",
              },
            ],
            unresponded: [],
          },
        ],
      },
      "/tasks": {
        tasks: [{ title: secret, status: "SECRET-1", timeframeBucket: "SECRET-1", dueAt: secret }],
      },
    };
    authFetch.mockImplementation(async (url) => json(odd[toolRoute(url)!]));
    open();
    expect(await callNamed("cire_list_guests")).toEqual({
      wedding: WEDDING,
      households: [
        {
          familyName: null,
          invitationOff: null,
          guests: [{ firstName: null, lastName: null, events: null }],
        },
      ],
    });
    expect(await callNamed("cire_list_replies")).toEqual({
      wedding: WEDDING,
      events: [
        {
          name: null,
          invited: null,
          attending: null,
          declined: null,
          maybe: null,
          noResponse: 0,
          households: [
            {
              familyName: null,
              invitationOff: null,
              guests: [{ firstName: null, lastName: null, status: null }],
            },
          ],
        },
      ],
    });
    expect(await callNamed("cire_list_tasks")).toEqual({
      wedding: WEDDING,
      tasks: [{ title: null, status: null, timeframe: null, dueAt: null }],
    });
  });

  it("gives an event the route does not name as null, after the named ones", async () => {
    authFetch.mockImplementation(async (url) =>
      toolRoute(url) === "/events" ? json([EVENTS[1]]) : answerFor(url),
    );
    open();
    const answer = await callNamed("cire_list_guests");
    expect(answer).toMatchObject({
      households: [
        { guests: [{ events: ["Dinner"] }, { events: ["Dinner", null] }] },
        { guests: [{ events: ["Dinner", null] }] },
      ],
    });
  });

  it("fills in nothing a row leaves out", async () => {
    const bare: Record<string, unknown> = {
      "/guests": [{}],
      "/households": [{}],
      "/events": [{}],
      "/rsvps": { events: [{ guests: [{}], unresponded: [] }] },
      "/tasks": { tasks: [{}] },
    };
    authFetch.mockImplementation(async (url) => json(bare[toolRoute(url)!]));
    open();
    expect(await callNamed("cire_list_guests")).toEqual({
      wedding: WEDDING,
      households: [
        {
          familyName: null,
          invitationOff: null,
          guests: [{ firstName: null, lastName: null, events: null }],
        },
      ],
    });
    expect(await callNamed("cire_list_replies")).toMatchObject({
      events: [{ name: null, invited: null, attending: null, declined: null, maybe: null }],
    });
    expect(await callNamed("cire_list_tasks")).toEqual({
      wedding: WEDDING,
      tasks: [{ title: null, status: null, timeframe: null, dueAt: null }],
    });
  });
});

describe("a name the route leaves out", () => {
  const NAME_FIELDS = new Set(["firstName", "lastName", "familyName", "name", "title"]);
  const without = (answer: unknown, value: "" | undefined): unknown =>
    JSON.parse(JSON.stringify(answer), (key, given) => (NAME_FIELDS.has(key) ? value : given));

  it.each([
    ["missing", undefined],
    ["empty", ""],
  ] as const)("is never made up from a withheld value when it is %s", async (_, value) => {
    authFetch.mockImplementation(async (url) => json(without(await answerFor(url).json(), value)));
    open();
    for (const name of NAMES) {
      const answer = await callNamed(name);
      expect(answer).not.toHaveProperty("error");
      const text = JSON.stringify(answer);
      expect(text).not.toContain("Smith");
      for (const withheld of WITHHELD) expect(text).not.toContain(withheld);
    }
  });
});

describe("the replies an agent asks for", () => {
  const narrowed = (narrowing: Record<string, unknown>) =>
    callNamed("cire_list_replies", { weddingId: "wed_a", ...narrowing });
  const [ceremony, dinner] = EXPECTED.cire_list_replies.events;
  const perth = (...guests: object[]) => ({ familyName: "Smith", invitationOff: false, guests });
  const hobart = (...guests: object[]) => ({ familyName: "Smith", invitationOff: true, guests });
  const repliesAre = (events: object[]) =>
    authFetch.mockImplementation(async (url) =>
      toolRoute(url) === "/rsvps" ? json({ events }) : answerFor(url),
    );

  it("by status keep every event and its whole counts, and drop a household with nobody left", async () => {
    open();
    expect(await narrowed({ status: "no_response" })).toEqual({
      wedding: WEDDING,
      events: [
        {
          ...ceremony,
          households: [
            perth({ firstName: "Cy", lastName: "", status: "no_response" }),
            hobart({ firstName: "Bo", lastName: "Smith", status: "no_response" }),
          ],
        },
        {
          ...dinner,
          households: [perth({ firstName: "Cy", lastName: "", status: "no_response" })],
        },
      ],
    });
    expect(requested()).toEqual(["/rsvps", "/households"]);
  });

  it.each([
    ["attending", [["Ada"], []]],
    ["declined", [[], ["Bo"]]],
    ["maybe", [[], ["Ada"]]],
    ["no_response", [["Cy", "Bo"], ["Cy"]]],
  ])("by %s are those and no others", async (status, names) => {
    open();
    const { events } = (await narrowed({ status })) as {
      events: { households: { guests: { firstName: string }[] }[] }[];
    };
    expect(
      events.map((event) =>
        event.households.flatMap((home) => home.guests.map((guest) => guest.firstName)),
      ),
    ).toEqual(names);
  });

  it("by event are that event's, whole", async () => {
    open();
    expect(await narrowed({ event: "Dinner" })).toEqual({ wedding: WEDDING, events: [dinner] });
  });

  it("by both are that event's guests with that reply", async () => {
    open();
    expect(await narrowed({ event: "Dinner", status: "declined" })).toEqual({
      wedding: WEDDING,
      events: [
        {
          ...dinner,
          households: [hobart({ firstName: "Bo", lastName: "Smith", status: "declined" })],
        },
      ],
    });
  });

  it("by a name two events share are both events'", async () => {
    repliesAre(RSVPS.events.map((event) => ({ ...event, name: "Party" })));
    open();
    expect(await narrowed({ event: "Party" })).toEqual({
      wedding: WEDDING,
      events: [
        { ...ceremony, name: "Party" },
        { ...dinner, name: "Party" },
      ],
    });
  });

  it("leave out a guest whose reply the route words another way", async () => {
    const [first] = RSVPS.events;
    repliesAre([{ ...first, guests: [{ ...first!.guests[0], status: "tentative" }] }]);
    open();
    for (const status of ["attending", "declined", "maybe"]) {
      expect(await narrowed({ status })).toEqual({
        wedding: WEDDING,
        events: [{ ...ceremony, households: [] }],
      });
    }
    expect(JSON.stringify(await narrowed({ status: "no_response" }))).not.toContain("Ada");
  });

  it.each(["dinner", "Dinner ", "", "evt_dinner", "SECRET-1"])(
    "by an event the wedding does not have, %j, are refused in fixed words",
    async (event) => {
      open();
      expect(await narrowed({ event })).toEqual({ error: "unknown_event" });
      expect(await narrowed({ event, status: "declined" })).toEqual({ error: "unknown_event" });
      expect(requested()).toEqual(["/rsvps", "/households", "/rsvps", "/households"]);
    },
  );

  it("of a wedding with no events are an empty list, unless one is asked for", async () => {
    repliesAre([]);
    open();
    expect(await narrowed({})).toEqual({ wedding: WEDDING, events: [] });
    expect(await narrowed({ status: "maybe" })).toEqual({ wedding: WEDDING, events: [] });
    expect(await narrowed({ event: "Dinner" })).toEqual({ error: "unknown_event" });
  });

  it("by an event the route gives no name are refused, not matched", async () => {
    repliesAre([{ ...RSVPS.events[0], name: null }]);
    open();
    expect(await narrowed({ event: "null" })).toEqual({ error: "unknown_event" });
  });

  it.each([
    [{ status: "going" }, "unknown_status"],
    [{ status: "Attending" }, "unknown_status"],
    [{ status: "" }, "unknown_status"],
    [{ status: null }, "unknown_status"],
    [{ status: ["attending"] }, "unknown_status"],
    [{ status: "SECRET-1", event: "Dinner" }, "unknown_status"],
    [{ event: null }, "unknown_event"],
    [{ event: ["Dinner"] }, "unknown_event"],
    [{ event: 1, status: "maybe" }, "unknown_event"],
  ])("by %j are refused with no request, and cost none of the allowance", async (bad, error) => {
    open();
    for (let sent = 0; sent < 13; sent += 1) expect(await narrowed(bad)).toEqual({ error });
    expect(authFetch).not.toHaveBeenCalled();
    expect(await callNamed("cire_list_replies")).toEqual(EXPECTED.cire_list_replies);
  });

  it("give way to what the wedding and the route say", async () => {
    const seat = open();
    const replies = page.tools.get("cire_list_replies")!;
    const input = { weddingId: "wed_a", event: "SECRET-1" };
    authFetch.mockImplementation(async () => json({ error: "forbidden" }, 403));
    expect(await call(replies, input)).toEqual({ status: 403, error: "forbidden" });
    expect(await narrowed({ weddingId: "wed_b", status: "going" })).toEqual({
      error: "wrong_wedding",
    });
    authFetch.mockImplementation(async (url) => {
      seat.setWedding(null);
      return answerFor(url);
    });
    expect(await call(replies, input)).toEqual({ error: "wedding_closed" });
  });

  it("are offered by the schema, with the four words, and neither is required", () => {
    open();
    const { inputSchema, description } = page.tools.get("cire_list_replies")!;
    expect(inputSchema).toMatchObject({
      properties: {
        status: { type: "string", enum: ["attending", "declined", "maybe", "no_response"] },
        event: { type: "string" },
      },
      required: ["weddingId"],
    });
    expect(description).toContain("much smaller");
    const { status, event } = propertiesOf("cire_list_replies");
    expect(status!.description).toContain("with this reply");
    expect(event!.description).toContain("as this tool returns it");
    for (const name of ["cire_list_guests", "cire_list_tasks"] as const) {
      expect(Object.keys(propertiesOf(name))).toEqual(["weddingId"]);
    }
  });
});

describe("a refusal", () => {
  const refusals = [
    [403, { error: "forbidden" }, { status: 403, error: "forbidden" }],
    [404, { error: "wedding_not_found" }, { status: 404, error: "wedding_not_found" }],
    [
      402,
      { error: "payment_required", tier: "gold" },
      { status: 402, error: "payment_required", tier: "gold" },
    ],
    [429, { error: "Too many requests" }, { status: 429, error: null }],
    [500, { error: "SMITH-IVY-QM42", tier: "SMITH-IVY-QM42" }, { status: 500, error: null }],
  ] as const;

  for (const name of NAMES) {
    it.each(refusals)(
      `${name} hands back a %i once, in fixed words`,
      async (status, body, said) => {
        authFetch.mockImplementation(async () => json(body, status));
        open();
        expect(await callNamed(name)).toEqual(said);
        expect(requested()).toEqual(ROUTES_OF[name]);
      },
    );
  }

  it.each(["/guests", "/events"])("of %s alone is the guest tool's answer", async (refused) => {
    authFetch.mockImplementation(async (url) =>
      toolRoute(url) === refused ? json({ error: "forbidden" }, 403) : answerFor(url),
    );
    open();
    expect(await callNamed("cire_list_guests")).toEqual({ status: 403, error: "forbidden" });
  });

  it("with no body it can read is its status alone", async () => {
    authFetch.mockImplementation(async () => new Response("<html>", { status: 502 }));
    open();
    expect(await callNamed("cire_list_tasks")).toEqual({ status: 502, error: null });
  });

  it("with a body of null is its status alone", async () => {
    authFetch.mockImplementation(async () => json(null, 403));
    open();
    expect(await callNamed("cire_list_tasks")).toEqual({ status: 403, error: null });
  });

  it("of an ended session is a 401, though it closes the tools on its way", async () => {
    const seat = open();
    authFetch.mockImplementation(async () => {
      seat.setWedding(null);
      throw new AuthExpiredError();
    });
    const tasks = page.tools.get("cire_list_tasks");
    expect(await call(tasks)).toEqual({ status: 401, error: "unauthorised" });
    expect(requested()).toEqual(["/tasks"]);
  });

  it("of the route still says so when the wedding closes meanwhile", async () => {
    const seat = open();
    authFetch.mockImplementation(async () => {
      seat.setWedding(null);
      return json({ error: "forbidden" }, 403);
    });
    const tasks = page.tools.get("cire_list_tasks");
    expect(await call(tasks)).toEqual({ status: 403, error: "forbidden" });
  });
});

describe("a read that does not work", () => {
  it.each(NAMES)("%s says so without the reason, and sends nothing more", async (name) => {
    authFetch.mockImplementation(async () => {
      throw new TypeError("https://api.test/SMITH-IVY-QM42 failed");
    });
    open();
    expect(await callNamed(name)).toEqual({ error: "read_failed" });
    expect(requested()).toEqual(ROUTES_OF[name]);
  });

  it.each([
    ["not JSON", () => new Response("<html>")],
    ["null", () => json(null)],
    ["another shape", () => json({ error: "SMITH-IVY-QM42" })],
    ["rows that are not rows", () => json({ events: [null], tasks: ["x"] })],
  ])("an answer that is %s is no answer", async (_, answer) => {
    authFetch.mockImplementation(async () => answer());
    open();
    for (const name of NAMES) expect(await callNamed(name)).toEqual({ error: "read_failed" });
  });

  it("never reports the guests who have not replied as none when the route leaves them out", async () => {
    authFetch.mockImplementation(async (url) =>
      toolRoute(url) === "/rsvps"
        ? json({ events: [{ ...RSVPS.events[0], unresponded: undefined }] })
        : answerFor(url),
    );
    open();
    expect(await callNamed("cire_list_replies")).toEqual({ error: "read_failed" });
  });
});

describe("the wedding a call names", () => {
  it.each([
    [{ weddingId: "wed_b" }],
    [{}],
    [{ weddingId: null }],
    [{ weddingId: ["wed_a"] }],
    [undefined],
  ])("%j is refused with no request", async (input) => {
    open();
    for (const name of NAMES) {
      const tool = page.tools.get(name)!;
      const answer = await tool.execute(input as Record<string, unknown>, {
        signal: new AbortController().signal,
      });
      expect(answer).toEqual({ error: "wrong_wedding" });
    }
    expect(authFetch).not.toHaveBeenCalled();
  });

  it.each([
    [{ state: "declined" }],
    [{ Status: "declined" }],
    [{ "SECRET-1": "SECRET-1" }],
    [{ event: "Dinner", state: "declined" }],
    [{ status: "going", state: undefined }],
    [{ toString: "declined" }],
    [{ constructor: "declined" }],
    [JSON.parse('{ "__proto__": "declined" }') as Record<string, unknown>],
  ])("beside an input no tool has, %j, is refused at no cost", async (extra) => {
    open();
    const input = Object.defineProperties(
      { weddingId: "wed_a" },
      Object.getOwnPropertyDescriptors(extra),
    );
    for (let sent = 0; sent < 5; sent += 1) {
      for (const name of NAMES) {
        expect(await callNamed(name, input)).toEqual({ error: "unknown_input" });
      }
    }
    expect(authFetch).not.toHaveBeenCalled();
    expect(await callNamed("cire_list_replies")).toEqual(EXPECTED.cire_list_replies);
  });

  it("beside an input only the replies tool has is refused by the others", async () => {
    open();
    for (const name of ["cire_list_guests", "cire_list_tasks"] as const) {
      for (const extra of [{ event: "Dinner" }, { status: "declined" }, { status: undefined }]) {
        expect(await callNamed(name, { weddingId: "wed_a", ...extra })).toEqual({
          error: "unknown_input",
        });
      }
    }
    expect(authFetch).not.toHaveBeenCalled();
  });

  it("is looked at before the other inputs, and nothing inherited counts as one", async () => {
    open();
    expect(await callNamed("cire_list_replies", { weddingId: "wed_b", state: "x" })).toEqual({
      error: "wrong_wedding",
    });
    const input = Object.assign(Object.create({ state: "declined" }) as object, {
      weddingId: "wed_a",
    });
    expect(await callNamed("cire_list_replies", input)).toEqual(EXPECTED.cire_list_replies);
  });

  it("comes with a schema that takes no other input", () => {
    open();
    for (const tool of page.tools.values()) {
      expect(tool.inputSchema).toMatchObject({ additionalProperties: false });
    }
  });

  it("is the one the schema offers, and its id is escaped into the route", async () => {
    open({ id: "wed/1", role: "viewer" });
    for (const tool of page.tools.values()) {
      expect(tool.inputSchema).toMatchObject({
        type: "object",
        properties: { weddingId: { type: "string", enum: ["wed/1"] } },
        required: ["weddingId"],
      });
    }
    await callNamed("cire_list_tasks", { weddingId: "wed/1" });
    expect(authFetch.mock.calls[0]![0]).toMatch(/\/api\/organiser\/weddings\/wed%2F1\/tasks$/);
  });
});

describe("a call still out when the tools go", () => {
  const ways: [string, (seat: ReturnType<typeof open>) => void][] = [
    ["the wedding closes", (seat) => seat.setWedding(null)],
    ["another wedding opens", (seat) => seat.setWedding({ id: "wed_b", role: "owner" })],
    ["the role narrows to helper", (seat) => seat.setWedding({ id: "wed_a", role: "helper" })],
    ["the role changes", (seat) => seat.setWedding({ id: "wed_a", role: "viewer" })],
    ["the host signs out", (seat) => seat.close()],
    ["the dashboard goes", () => dispose!()],
  ];

  for (const name of NAMES) {
    it.each(ways)(`${name} hands back no data when %s, and stops its request`, async (_, go) => {
      const landed = deferred();
      const sent = deferred();
      authFetch.mockImplementation(async (url) => {
        if (requested().length === ROUTES_OF[name].length) sent.resolve();
        await landed.promise;
        return answerFor(url);
      });
      const seat = open();
      const answer = callNamed(name);
      await sent.promise;
      go(seat);
      for (const [, init] of authFetch.mock.calls) expect(init!.signal!.aborted).toBe(true);
      landed.resolve();
      expect(await answer).toEqual({ error: "wedding_closed" });
    });
  }

  it("answers wedding_closed when stopping the request is what ends it", async () => {
    authFetch.mockImplementation(
      (_, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason));
        }),
    );
    const seat = open();
    const answer = callNamed("cire_list_guests");
    seat.setWedding(null);
    expect(await answer).toEqual({ error: "wedding_closed" });
  });
});

describe("a call the agent cancels", () => {
  it("stops its request and rejects", async () => {
    authFetch.mockImplementation(
      (_, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason));
        }),
    );
    open();
    const agent = new AbortController();
    const answer = callNamed("cire_list_tasks", undefined, agent.signal);
    agent.abort();
    await expect(answer).rejects.toMatchObject({ name: "AbortError" });
    expect(authFetch.mock.calls[0]![1]!.signal!.aborted).toBe(true);
  });

  it.each([
    ["an answer it cannot read", () => new Response("SMITH-IVY-QM42")],
    ["a refusal", () => json({ error: "forbidden" }, 403)],
  ])("rejects with the agent's own reason, whatever it met: %s", async (_, answer) => {
    const agent = new AbortController();
    const reason = new Error("changed my mind");
    authFetch.mockImplementation(async () => {
      agent.abort(reason);
      return answer();
    });
    open();
    await expect(callNamed("cire_list_tasks", undefined, agent.signal)).rejects.toBe(reason);
  });
});

describe("a browser that passes no signal", () => {
  it("still has its call stopped and answered when the wedding closes", async () => {
    authFetch.mockImplementation(
      (_, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason));
        }),
    );
    const seat = open();
    for (const options of [undefined, {}]) {
      seat.setWedding({ id: "wed_a", role: "owner" });
      const execute = page.tools.get("cire_list_tasks")!.execute as (
        input: Record<string, unknown>,
        options?: object,
      ) => Promise<unknown>;
      const answer = execute({ weddingId: "wed_a" }, options);
      seat.setWedding(null);
      expect(await answer).toEqual({ error: "wedding_closed" });
    }
  });

  it("works in a browser that passes no signal", async () => {
    open();
    const tool = page.tools.get("cire_list_tasks")!;
    const execute = tool.execute as (input: Record<string, unknown>) => Promise<unknown>;
    expect(await execute({ weddingId: "wed_a" })).toEqual(EXPECTED.cire_list_tasks);
  });
});

describe("when the tools are there", () => {
  it.each(["owner", "editor", "viewer"] as const)("a %s gets the three", (role) => {
    open({ id: "wed_a", role });
    expect([...page.tools.keys()]).toEqual(NAMES);
  });

  it("a helper, and a page with no wedding open, get none", () => {
    open({ id: "wed_a", role: "helper" });
    expect(page.registerTool).not.toHaveBeenCalled();
    dispose!();
    open(null);
    expect(page.registerTool).not.toHaveBeenCalled();
  });

  it("they come when a helper opened after no wedding is raised to viewer", () => {
    const seat = open(null);
    seat.setWedding({ id: "wed_a", role: "helper" });
    expect(page.tools.size).toBe(0);
    seat.setWedding({ id: "wed_a", role: "viewer" });
    expect([...page.tools.keys()]).toEqual(NAMES);
  });

  it("they follow the wedding and the role, and go with the dashboard", () => {
    const seat = open();
    seat.setWedding(null);
    expect(page.tools.size).toBe(0);
    seat.setWedding({ id: "wed_b", role: "owner" });
    expect([...page.tools.keys()]).toEqual(NAMES);
    seat.setWedding({ id: "wed_b", role: "helper" });
    expect(page.tools.size).toBe(0);
    seat.setWedding({ id: "wed_b", role: "editor" });
    expect([...page.tools.keys()]).toEqual(NAMES);
    dispose!();
    expect(page.tools.size).toBe(0);
  });

  it("closing them is for good", () => {
    const seat = open();
    expect(page.tools.size).toBe(3);
    seat.close();
    expect(page.tools.size).toBe(0);
    seat.setWedding({ id: "wed_b", role: "owner" });
    expect(page.tools.size).toBe(0);
  });

  it("one kept past its wedding sends nothing", async () => {
    const seat = open();
    const kept = [...page.tools.values()];
    expect(kept).toHaveLength(3);
    seat.setWedding(null);
    for (const tool of kept) expect(await call(tool)).toEqual({ error: "wedding_closed" });
    expect(authFetch).not.toHaveBeenCalled();
  });

  it("a reread that changes neither the wedding nor the role leaves them, and a call out, alone", async () => {
    const seat = open();
    const landed = deferred();
    authFetch.mockImplementation(async (url) => {
      await landed.promise;
      return answerFor(url);
    });
    const answer = callNamed("cire_list_tasks");
    seat.setWedding({ id: "wed_a", role: "owner" });
    landed.resolve();
    expect(await answer).toEqual(EXPECTED.cire_list_tasks);
    expect(page.registerTool).toHaveBeenCalledTimes(3);
  });
});

describe("the browser's side", () => {
  it("navigator.modelContext alone is used", async () => {
    Reflect.deleteProperty(document, "modelContext");
    place(navigator, page);
    open();
    expect(await callNamed("cire_list_tasks")).toEqual(EXPECTED.cire_list_tasks);
  });

  it("with both, only the document's is", () => {
    const old = registry();
    place(navigator, old);
    open();
    expect(page.registerTool).toHaveBeenCalledTimes(3);
    expect(old.registerTool).not.toHaveBeenCalled();
  });

  it("with neither, nothing happens", () => {
    Reflect.deleteProperty(document, "modelContext");
    const seat = open();
    seat.setWedding(null);
    seat.close();
    expect(page.registerTool).not.toHaveBeenCalled();
    expect(authFetch).not.toHaveBeenCalled();
  });

  it.each([
    [
      "throws",
      () => {
        throw new TypeError("no");
      },
    ],
    ["rejects", () => Promise.reject(new DOMException("no", "NotAllowedError"))],
  ])("a registry that %s is let be", async (_, registerTool) => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const refusing = vi.fn(registerTool);
    place(document, { registerTool: refusing });
    expect(() => open()).not.toThrow();
    expect(refusing).toHaveBeenCalledTimes(3);
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe("the allowance", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance"] });
  });

  it("sends twelve calls a minute over the three tools, whatever wedding is open", async () => {
    const seat = open();
    for (let sent = 0; sent < 6; sent += 1) {
      expect(await callNamed("cire_list_replies")).toEqual(EXPECTED.cire_list_replies);
    }
    vi.advanceTimersByTime(30_000);
    seat.setWedding({ id: "wed_b", role: "owner" });
    const inB = { weddingId: "wed_b" };
    for (let sent = 0; sent < 6; sent += 1) {
      expect(await callNamed("cire_list_tasks", inB)).toEqual(EXPECTED.cire_list_tasks);
    }
    authFetch.mockClear();
    for (const name of NAMES) {
      expect(await callNamed(name, inB)).toEqual({ error: "too_many_calls" });
    }
    vi.advanceTimersByTime(29_999);
    expect(await callNamed("cire_list_replies", inB)).toEqual({ error: "too_many_calls" });
    expect(authFetch).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    for (let sent = 0; sent < 6; sent += 1) {
      expect(await callNamed("cire_list_replies", inB)).toEqual(EXPECTED.cire_list_replies);
    }
    expect(await callNamed("cire_list_replies", inB)).toEqual({ error: "too_many_calls" });
  });

  it("is not spent by a call that sends nothing", async () => {
    open();
    for (let sent = 0; sent < 20; sent += 1) {
      await callNamed("cire_list_replies", { weddingId: "wed_b" });
    }
    expect(await callNamed("cire_list_replies")).toEqual(EXPECTED.cire_list_replies);
  });
});

describe("what an agent is told", () => {
  it("the address the portal gives an open wedding", () => {
    open();
    const { weddingId } = propertiesOf("cire_list_guests");
    const prefix = /after (#\S*\/)\.$/.exec(weddingId!.description)?.[1];
    expect(prefix).toBeTruthy();
    const address = serializeRoute({
      view: "weddings",
      weddingId: "wed_a",
      module: DEFAULT_MODULE,
      sub: defaultSub(DEFAULT_MODULE),
    });
    expect(address).toBe(`${prefix}wed_a`);
  });

  it("that the names and titles in every answer pass on", () => {
    open();
    for (const tool of page.tools.values()) {
      expect(tool.description).toMatch(
        /pass to the agent that calls this, and to whoever runs that agent/,
      );
    }
    expect(page.tools.get("cire_list_tasks")!.description).toContain("Titles can name people");
  });

  it("which wedding the id is", () => {
    open();
    expect(JSON.stringify(page.tools.get("cire_list_guests")!.inputSchema)).toContain("#/w/");
  });

  it("each tool is read-only, and marks what people typed", () => {
    open();
    expect(page.tools.size).toBe(3);
    for (const tool of page.tools.values()) {
      expect(tool.annotations).toEqual({ readOnlyHint: true, untrustedContentHint: true });
    }
  });

  it("where the names go, and that the page is open to it anyway", () => {
    open();
    for (const name of ["cire_list_guests", "cire_list_replies"] as const) {
      const { description } = page.tools.get(name)!;
      expect(description).toContain("Guests' names pass to the agent that calls this");
      expect(description).toContain("turned off");
    }
    expect(page.tools.get("cire_list_replies")!.description).toContain("taken off the event");
    for (const tool of page.tools.values()) {
      expect(tool.description).toContain("can already read this page");
      expect(tool.description).not.toMatch(/protect|prevent|only way|cannot (see|read)/i);
    }
  });

  it("no tool is offered to another origin", () => {
    open();
    expect(page.registerTool).toHaveBeenCalledTimes(3);
    for (const [, options] of page.registerTool.mock.calls) {
      expect(Object.keys(options!)).toEqual(["signal"]);
    }
  });

  it("no tool sends anything but a plain read", async () => {
    open();
    for (const name of NAMES) await callNamed(name);
    expect(authFetch).toHaveBeenCalledTimes(5);
    for (const [, init] of authFetch.mock.calls) expect(Object.keys(init!)).toEqual(["signal"]);
  });
});
