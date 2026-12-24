import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";

const { screenLoad, testNode } = vi.hoisted(() => {
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  return {
    screenLoad: { asked: false, arrived, arrive: () => arrive() },
    testNode: (testId: string): HTMLElement => {
      const node = document.createElement("div");
      node.dataset.testid = testId;
      return node;
    },
  };
});

vi.mock("@shared/toast", () => ({
  Toaster: () => null,
  toast: { success: () => {}, error: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/realtime", () => ({
  weddingTopicUrl: () => null,
  reportRealtimeFallback: () => {},
}));
vi.mock("../../src/components/ModuleShell", () => ({
  warmPanel: () => {},
  default: () => testNode("module-shell"),
}));
vi.mock("../../src/components/RunSheetView", async () => {
  screenLoad.asked = true;
  await screenLoad.arrived;
  return { default: () => testNode("run-sheet") };
});

import OrganiserApp from "../../src/components/OrganiserApp";
import { __resetWeddingScope } from "../../src/lib/wedding-scope";
import { answerFor, EXPECTED, json } from "../test-support/agent-tool-answers";
import { startOrganiserServer } from "../test-support/organiser-server";

const registered = () => document.modelContext!.getTools();
const names = async () => (await registered()).map((tool) => tool.name).toSorted();

async function call(name: string): Promise<unknown> {
  const tool = (await registered()).find((one) => one.name === name);
  return JSON.parse(await document.modelContext!.executeTool(tool!, { weddingId: "wed_a" }));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  __resetWeddingScope();
  history.replaceState(null, "", window.location.pathname + window.location.search);
});

it("the tools are gone, and a read still out is withheld, while a helper's screen is loading", async () => {
  const server = startOrganiserServer();
  server.weddings = [{ id: "wed_a", role: "editor" }];
  history.replaceState(null, "", "#/w/wed_a");
  render(() => <OrganiserApp />);
  await expect.poll(names).toEqual(Object.keys(EXPECTED));

  let land = () => {};
  const landed = new Promise<void>((resolve) => (land = resolve));
  server.route = async (url) => {
    await landed;
    return answerFor(url);
  };
  const answer = call("cire_list_guests");
  await waitFor(() => expect(server.asked.some((line) => line.endsWith("/events"))).toBe(true));

  server.weddings = [{ id: "wed_a", role: "helper" }];
  server.route = () => json({ error: "forbidden" }, 403);
  expect(await call("cire_list_tasks")).toEqual({ status: 403, error: "forbidden" });
  await waitFor(() => expect(screenLoad.asked).toBe(true));

  expect(await names()).toEqual([]);
  land();
  expect(await answer).toEqual({ error: "wedding_closed" });
  expect(screen.queryByTestId("run-sheet")).toBeNull();

  screenLoad.arrive();
  await waitFor(() => expect(screen.getByTestId("run-sheet")).toBeTruthy());
  expect(await names()).toEqual([]);
});
