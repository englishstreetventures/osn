import { createRoot, createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAgentTools } from "../../src/lib/agent-tools";
import type { WeddingRole } from "../../src/lib/wedding-roles";
import {
  answerFor,
  EXPECTED,
  GUESTS,
  HOUSEHOLDS,
  json,
  RSVPS,
  toolRoute,
  WEDDING,
} from "../test-support/agent-tool-answers";

type ToolName = keyof typeof EXPECTED;
type Open = { id: string; role: WeddingRole; displayName: string } | null;
type Household = {
  familyName: string | null;
  invitationOff: unknown;
  guests: { firstName: string | null }[];
};

const NAMES = Object.keys(EXPECTED) as ToolName[];
const OURS: Open = { id: "wed_a", role: "owner", displayName: WEDDING };

const tools = new Map<string, WebMCP.ModelContextTool>();
const registerTool = vi.fn(
  async (tool: WebMCP.ModelContextTool, options?: WebMCP.ModelContextRegisterToolOptions) => {
    tools.set(tool.name, tool);
    options?.signal?.addEventListener("abort", () => tools.delete(tool.name));
  },
);
const authFetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const requested = () => authFetch.mock.calls.map(([url]) => toolRoute(url)).toSorted();

let dispose: (() => void) | undefined;

function offer(wedding: () => Open): void {
  createRoot((done) => {
    dispose = done;
    createAgentTools({ wedding, authFetch });
  });
  flush();
}

function open(first = OURS) {
  const [wedding, setWedding] = createSignal<Open>(first);
  offer(wedding);
  return (next: Open) => {
    setWedding(() => next);
    flush();
  };
}

const call = (name: ToolName, narrowing = {}): Promise<unknown> =>
  Promise.resolve(
    tools
      .get(name)!
      .execute({ weddingId: "wed_a", ...narrowing }, { signal: new AbortController().signal }),
  );

const answering = (routes: Record<string, unknown>) =>
  authFetch.mockImplementation(async (url) => {
    const route = toolRoute(url)!;
    return route in routes ? json(routes[route]) : answerFor(url);
  });

const invited = async () =>
  ((await call("cire_list_guests")) as { households: Household[] }).households;

const replied = async () =>
  ((await call("cire_list_replies")) as { events: { households: Household[] }[] }).events.flatMap(
    (event) => event.households,
  );

const marks = (households: Household[]) =>
  households.map(({ guests, invitationOff }) => [guests[0]!.firstName, invitationOff]);

beforeEach(() => {
  Object.defineProperty(document, "modelContext", { configurable: true, value: { registerTool } });
  authFetch.mockImplementation(async (url) => answerFor(url));
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  tools.clear();
  registerTool.mockClear();
  authFetch.mockReset();
  Reflect.deleteProperty(document, "modelContext");
});

describe("a household whose invitation the hosts turned off", () => {
  it("is marked in the guest list, and the other of its name is not", async () => {
    open();
    expect(marks(await invited())).toEqual([
      ["Ada", false],
      ["Bo", true],
    ]);
  });

  it("is marked under every event of the replies, narrowed or not", async () => {
    open();
    expect(marks(await replied())).toEqual([
      ["Ada", false],
      ["Bo", true],
      ["Ada", false],
      ["Bo", true],
    ]);
    expect(await call("cire_list_replies", { event: "Dinner", status: "declined" })).toMatchObject({
      events: [{ households: [{ invitationOff: true, guests: [{ firstName: "Bo" }] }] }],
    });
  });

  it.each([
    [0, true],
    [null, false],
    [undefined, null],
    [true, null],
    [false, null],
    ["2026-12-23", null],
    [{ at: 1 }, null],
  ])("is told from deactivatedAt alone: %j reads %j", async (deactivatedAt, mark) => {
    answering({
      "/guests": GUESTS.map((guest) => ({ ...guest, deactivatedAt })),
      "/households": HOUSEHOLDS.map((household) => ({ ...household, deactivatedAt })),
    });
    open();
    for (const household of [...(await invited()), ...(await replied())]) {
      expect(household.invitationOff).toBe(mark);
    }
  });

  it("is never guessed at in the replies when the household list does not hold it", async () => {
    answering({
      "/guests": GUESTS.filter((guest) => guest.publicId !== "SMITH-IVY-QM42"),
      "/households": HOUSEHOLDS.filter((household) => household.publicId !== "SMITH-IVY-QM42"),
    });
    open();
    expect(marks(await replied())).toEqual([
      ["Ada", null],
      ["Bo", true],
      ["Ada", null],
      ["Bo", true],
    ]);
  });

  it.each([undefined, null, 7])("is never matched on a code that is not text: %j", async (code) => {
    const [first] = RSVPS.events;
    answering({
      "/households": HOUSEHOLDS.map((household) => ({ ...household, publicId: code })),
      "/rsvps": {
        events: [
          { ...first, guests: [{ ...first!.guests[0], familyCode: code }], unresponded: [] },
        ],
      },
    });
    open();
    expect(marks(await replied())).toEqual([["Ada", null]]);
  });
});

describe("the replies tool's second read", () => {
  it.each(["/households", "/rsvps"])(
    "refused at %s alone, the whole call is, after one request to each",
    async (refused) => {
      authFetch.mockImplementation(async (url) =>
        toolRoute(url) === refused ? json({ error: "forbidden" }, 403) : answerFor(url),
      );
      open();
      expect(await call("cire_list_replies")).toEqual({ status: 403, error: "forbidden" });
      expect(requested()).toEqual(["/households", "/rsvps"]);
    },
  );

  it("in another shape is no answer, not one with every mark missing", async () => {
    answering({ "/households": { households: HOUSEHOLDS } });
    open();
    expect(await call("cire_list_replies")).toEqual({ error: "read_failed" });
  });

  it.each([{}, { events: [null] }])(
    "beside a good one, replies in another shape are no answer, not a list with no events: %j",
    async (replies) => {
      answering({ "/rsvps": replies });
      open();
      expect(await call("cire_list_replies")).toEqual({ error: "read_failed" });
    },
  );
});

describe("the wedding's name", () => {
  it("opens each answer, and is null when it is not text", async () => {
    const rename = open();
    for (const name of NAMES) {
      const answer = (await call(name)) as object;
      expect(Object.entries(answer)[0]).toEqual(["wedding", WEDDING]);
    }
    rename({ ...OURS, displayName: { couple: "Ama" } } as unknown as Open);
    for (const name of NAMES) expect(await call(name)).toMatchObject({ wedding: null });
  });

  it("changed while a call is out is the new one in its answer, and the tools stay as they were", async () => {
    let land = () => {};
    const landed = new Promise<void>((resolve) => (land = resolve));
    authFetch.mockImplementation(async (url) => {
      await landed;
      return answerFor(url);
    });
    const rename = open();
    const answer = call("cire_list_tasks");
    rename({ ...OURS, displayName: "Ama & Jo" });
    for (const [, init] of authFetch.mock.calls) expect(init!.signal!.aborted).toBe(false);
    land();
    expect(await answer).toEqual({ ...EXPECTED.cire_list_tasks, wedding: "Ama & Jo" });
    expect(registerTool).toHaveBeenCalledTimes(3);
  });

  it("is never another wedding's: a call withholds its answer once a different one is open", async () => {
    let now: Open = OURS;
    offer(() => now);
    authFetch.mockImplementation(async (url) => {
      now = { id: "wed_b", role: "owner", displayName: "Rosa & Sam" };
      return answerFor(url);
    });
    expect(await call("cire_list_tasks")).toEqual({ error: "wedding_closed" });
  });

  it("is never sought once no wedding is open: the call withholds its answer", async () => {
    let now: Open = OURS;
    offer(() => now);
    authFetch.mockImplementation(async (url) => {
      now = null;
      return answerFor(url);
    });
    expect(await call("cire_list_tasks")).toEqual({ error: "wedding_closed" });
  });

  it("is in no refusal", async () => {
    open();
    expect(await call("cire_list_replies", { event: "Lunch" })).toEqual({ error: "unknown_event" });
    expect(await call("cire_list_replies", { status: "going" })).toEqual({
      error: "unknown_status",
    });
    expect(await call("cire_list_guests", { weddingId: "wed_b" })).toEqual({
      error: "wrong_wedding",
    });
    authFetch.mockImplementation(async () => json({ error: "forbidden" }, 403));
    for (const name of NAMES) {
      expect(await call(name)).toEqual({ status: 403, error: "forbidden" });
    }
  });
});

describe("what an agent is told of them", () => {
  it("what the mark means, and that the counts hold those households too", () => {
    open();
    for (const name of ["cire_list_guests", "cire_list_replies"]) {
      const { description } = tools.get(name)!;
      expect(description).toMatch(/turned off is still listed, with `invitationOff` true/);
      expect(description).toMatch(/null when that is not known/);
      expect(description).not.toContain("nothing marks it");
    }
    expect(tools.get("cire_list_replies")!.description).toMatch(
      /counts include the guests of such households/,
    );
  });

  it("that the wedding's name, often the couple's names, passes on too", () => {
    open();
    expect(tools.size).toBe(3);
    for (const { description } of tools.values()) {
      expect(description).toMatch(/wedding's name, often the couple's names, passes to them too/);
    }
  });
});
