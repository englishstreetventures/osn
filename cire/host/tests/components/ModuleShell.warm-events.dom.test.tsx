import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

const chunk = vi.hoisted(() => ({ asked: 0, lost: 1 }));
vi.mock("../../src/components/EventsView", () => {
  chunk.asked += 1;
  if (chunk.asked <= chunk.lost) throw new Error("chunk lost");
  return { default: () => <p>the events page</p> };
});

import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";

let idle: (() => void)[] = [];

beforeEach(() => {
  idle = [];
  vi.stubGlobal("requestIdleCallback", (work: () => void) => idle.push(work));
  vi.stubGlobal("cancelIdleCallback", (id: number) => {
    idle[id - 1] = () => {};
  });
  routeFetch(authFetchMock, {});
});

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  vi.unstubAllGlobals();
});

it("fetches the Events page's code once the portal is idle, and a fetch that fails there stops no later open", async () => {
  const left = renderOrganiserPage({ module: "guests", sub: "list", canEdit: false });
  flush();
  expect(idle.length).toBeGreaterThan(0);
  left.unmount();
  for (const work of idle.splice(0)) work();
  expect(chunk.asked).toBe(0);

  const page = renderOrganiserPage({ module: "guests", sub: "list" });
  flush();
  expect(chunk.asked).toBe(0);
  for (const work of idle.splice(0)) work();
  await waitFor(() => expect(chunk.asked).toBe(1));

  page.setSub("index");
  page.setModule("events");
  expect(await screen.findByText("the events page")).toBeTruthy();
  expect(chunk.asked).toBe(2);
});
