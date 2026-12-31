import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { commands } from "vitest/browser";

const left = vi.hoisted(() => vi.fn());

vi.mock("@shared/toast", () => ({
  Toaster: () => null,
  toast: { success: () => {}, error: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/api", async () => ({
  ...(await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api")),
  redirectToLogin: () => left("expired"),
  signOutToLogin: async (logout: () => Promise<void>) => {
    await logout();
    left("signed out");
  },
}));
vi.mock("../../src/lib/realtime", () => ({
  weddingTopicUrl: () => null,
  reportRealtimeFallback: () => {},
}));
const { testNode } = vi.hoisted(() => ({
  testNode: (testId: string, text = ""): HTMLElement => {
    const node = document.createElement("div");
    node.dataset.testid = testId;
    node.textContent = text;
    return node;
  },
}));
vi.mock("../../src/components/WeddingList", () => ({ default: () => testNode("wedding-list") }));
vi.mock("../../src/components/ModuleShell", () => ({
  warmPanel: () => {},
  default: (props: { weddingId: string }) => testNode("module-shell", props.weddingId),
}));
vi.mock("../../src/components/SecurityPanel", () => ({ default: () => testNode("security") }));

import OrganiserApp from "../../src/components/OrganiserApp";
import { __resetWeddingScope } from "../../src/lib/wedding-scope";
import { answerFor, EXPECTED, json, WEDDING, WITHHELD } from "../test-support/agent-tool-answers";
import { type OrganiserServer, startOrganiserServer } from "../test-support/organiser-server";

const NAMES = Object.keys(EXPECTED) as (keyof typeof EXPECTED)[];

const evidence: Record<string, unknown> = {};

let server: OrganiserServer;

const registered = () => document.modelContext!.getTools();
const names = async () => (await registered()).map((tool) => tool.name).toSorted();

async function call(name: string, weddingId = "wed_a", narrowing = {}): Promise<unknown> {
  const tool = (await registered()).find((one) => one.name === name);
  return JSON.parse(await document.modelContext!.executeTool(tool!, { weddingId, ...narrowing }));
}

const toolReads = () => server.asked.filter((line) => /\/weddings\/[^/]+\//.test(line));

async function goTo(hash: string, testId: string): Promise<void> {
  window.location.hash = hash;
  await waitFor(() => expect(screen.getByTestId(testId)).toBeTruthy());
}

async function openPortal(role = "owner"): Promise<void> {
  server.weddings = [
    { id: "wed_a", role },
    { id: "wed_b", role: "owner" },
  ];
  history.replaceState(null, "", "#/w/wed_a");
  render(() => <OrganiserApp />);
  await waitFor(() => expect(screen.getByTestId("module-shell").textContent).toBe("wed_a"));
  await expect.poll(names).toEqual(NAMES);
  await expect.poll(() => server.asked, { timeout: 5_000 }).toContain("GET /api/support");
}

beforeAll(async () => {
  if (!document.modelContext) {
    throw new Error(
      "this Chromium has no document.modelContext: it needs a build with WebMCP, started with --enable-features=WebMCP",
    );
  }
  await import("../../src/components/RunSheetView");
});

beforeEach(() => {
  server = startOrganiserServer();
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  left.mockReset();
  __resetWeddingScope();
  history.replaceState(null, "", window.location.pathname + window.location.search);
  const leaked = await names();
  if (leaked.length > 0) throw new Error(`tools outlived the page: ${leaked.join(", ")}`);
});

afterAll(async () => {
  await commands.writeFile(".vitest/webmcp/results.json", `${JSON.stringify(evidence, null, 2)}\n`);
});

describe("OrganiserApp's agent tools, in Chrome's own registry", () => {
  it("lists the three and answers each with its route's listed fields", async () => {
    await openPortal();
    const tools = (await registered()).toSorted((a, b) => (a.name < b.name ? -1 : 1));
    evidence.registry = tools.map(({ name, description, inputSchema, annotations }) => ({
      name,
      description,
      inputSchema,
      readOnlyHint: annotations?.readOnlyHint,
      untrustedContentHint: annotations?.untrustedContentHint,
    }));
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, untrustedContentHint: true });
    }
    expect(toolReads()).toEqual([]);

    const calls = [];
    for (const name of NAMES) {
      server.asked = [];
      server.answered = [];
      const result = await call(name);
      expect(result).toEqual(EXPECTED[name]);
      for (const withheld of WITHHELD) expect(JSON.stringify(result)).not.toContain(withheld);
      const requests = toolReads();
      const { answered } = server;
      expect(answered.map(({ request }) => request)).toEqual(requests);
      calls.push({ tool: name, input: { weddingId: "wed_a" }, requests, answered, result });
    }
    evidence.calls = calls;
    expect(calls.flatMap((one) => one.requests)).toEqual([
      "GET /api/organiser/weddings/wed_a/guests",
      "GET /api/organiser/weddings/wed_a/events",
      "GET /api/organiser/weddings/wed_a/rsvps",
      "GET /api/organiser/weddings/wed_a/households",
      "GET /api/organiser/weddings/wed_a/tasks",
    ]);
  });

  it("answers for one event and one reply, and refuses one it does not know", async () => {
    await openPortal();
    server.answered = [];
    const asks = [
      { event: "Dinner", status: "declined" },
      { event: "Lunch" },
      { status: "going" },
      { state: "declined" },
    ];
    const results: unknown[] = [];
    const routes: OrganiserServer["answered"][] = [];
    for (const narrowing of asks) {
      const before = server.answered.length;
      results.push(await call("cire_list_replies", "wed_a", narrowing));
      routes.push(server.answered.slice(before));
    }
    const [, dinner] = EXPECTED.cire_list_replies.events;
    expect(results).toEqual([
      { wedding: WEDDING, events: [{ ...dinner, households: [dinner.households[1]] }] },
      { error: "unknown_event" },
      { error: "unknown_status" },
      { error: "unknown_input" },
    ]);
    expect(routes.map((answered) => answered.length)).toEqual([2, 2, 0, 0]);
    expect(server.answered).toHaveLength(4);
    evidence.narrowed = asks.map((input, at) => ({
      tool: "cire_list_replies",
      input: { weddingId: "wed_a", ...input },
      answered: routes[at],
      result: results[at],
    }));
  });

  it("hands back the 401 of a session that ended, once, and then goes", async () => {
    await openPortal();
    server.signedIn = false;
    server.asked = [];
    server.answered = [];

    const result = await call("cire_list_replies");

    expect(result).toEqual({ status: 401, error: "unauthorised" });
    expect(toolReads()).toEqual([
      "GET /api/organiser/weddings/wed_a/rsvps",
      "GET /api/organiser/weddings/wed_a/households",
    ]);
    await waitFor(() => expect(left).toHaveBeenCalledWith("expired"));
    expect(await names()).toEqual([]);
    evidence.signedOut = { tool: "cire_list_replies", answered: server.answered, result };
  });

  it("hands back a viewer's 403, once, and goes when the reread list drops the seat", async () => {
    await openPortal("viewer");
    server.route = () => json({ error: "forbidden" }, 403);
    server.weddings = [{ id: "wed_b", role: "owner" }];
    server.asked = [];
    server.answered = [];

    const result = await call("cire_list_tasks");

    expect(result).toEqual({ status: 403, error: "forbidden" });
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(await names()).toEqual([]);
    expect(toolReads()).toEqual(["GET /api/organiser/weddings/wed_a/tasks"]);
    expect(server.asked).toContain("GET /api/organiser/weddings");
    evidence.noAccess = {
      tool: "cire_list_tasks",
      role: "viewer",
      answered: server.answered,
      result,
    };
  });

  it("go on the list and on Security, and follow the wedding that is open", async () => {
    await openPortal();
    await goTo("#/weddings", "wedding-list");
    expect(await names()).toEqual([]);

    await goTo("#/w/wed_b", "module-shell");
    await expect.poll(names).toEqual(NAMES);
    expect(await call("cire_list_tasks", "wed_a")).toEqual({ error: "wrong_wedding" });
    expect(await call("cire_list_tasks", "wed_b")).toEqual(EXPECTED.cire_list_tasks);

    await goTo("#/security", "security");
    expect(await names()).toEqual([]);
  });

  it("withhold a read still out when the seat narrows to a helper's, and leave the helper none", async () => {
    await openPortal("editor");
    let land = () => {};
    const landed = new Promise<void>((resolve) => (land = resolve));
    server.route = async (url) => {
      await landed;
      return answerFor(url);
    };
    const answer = call("cire_list_guests");
    await waitFor(() => expect(toolReads().length).toBe(2));

    server.weddings = [{ id: "wed_a", role: "helper" }];
    server.route = async (url) => {
      if (!url.endsWith("/tasks")) return json({});
      return json({ error: "forbidden" }, 403);
    };
    expect(await call("cire_list_tasks")).toEqual({ status: 403, error: "forbidden" });
    await waitFor(() => expect(screen.getByTestId("run-sheet-seat")).toBeTruthy());
    land();

    expect(await answer).toEqual({ error: "wedding_closed" });
    expect(await names()).toEqual([]);
  });

  it("go at the click on Sign out, while its request is still out", async () => {
    await openPortal();
    let land = () => {};
    server.signOut = new Promise<void>((resolve) => (land = resolve));
    server.asked = [];

    fireEvent.pointerDown(screen.getByRole("button", { name: /account menu/i }), { button: 0 });
    fireEvent.click(await screen.findByText(/Sign out/i));

    await waitFor(() => expect(server.asked).toContain("POST /api/auth/signout"));
    expect(await names()).toEqual([]);
    expect(left).not.toHaveBeenCalled();
    land();
    await waitFor(() => expect(left).toHaveBeenCalledWith("signed out"));
    expect(await names()).toEqual([]);
  });
});
