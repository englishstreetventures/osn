import { resetToasts, Toaster } from "@shared/toast";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  redirectToLogin: () => {},
}));

import QuestionsView from "../../src/components/QuestionsView";
import { __resetEventsCache } from "../../src/lib/events-store";
import type { RsvpQuestion } from "../../src/lib/rsvp-questions-api";

const BUS: RsvpQuestion = {
  id: "Bus",
  eventId: "evt_1",
  kind: "single_choice",
  scope: "person",
  prompt: "Which bus?",
  sortOrder: 0,
  rev: 0,
  retired: false,
  answerCount: 0,
  retiredSelections: 0,
  options: ["Early", "Late"].map((label, sortOrder) => ({
    id: label,
    label,
    sortOrder,
    retired: false,
    chosen: false,
    shownCount: 0,
  })),
};

afterEach(() => {
  resetToasts();
  cleanup();
  __resetEventsCache();
  authFetch.mockReset();
});

it("puts a deleted question back in its own place after the others were moved", async () => {
  const text = (id: string): RsvpQuestion => ({
    ...BUS,
    id,
    kind: "text",
    prompt: id,
    options: [],
  });
  const orders: unknown[] = [];
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/order")) orders.push(JSON.parse(String(init?.body)).orderedIds);
    return new Response(
      JSON.stringify(
        url.endsWith("/events")
          ? [{ id: "evt_1", name: "Ceremony" }]
          : { questions: ["Dress", "Song", "Hymn"].map(text) },
      ),
    );
  });
  render(() => (
    <>
      <QuestionsView weddingId="wed_1" tier="gold" canEdit canManage />
      <Toaster position="bottom-right" topLayer />
    </>
  ));
  await userEvent.click(await screen.findByRole("button", { name: "Delete “Song”" }));
  screen.getByRole("button", { name: /^Reorder Dress/ }).focus();
  await userEvent.keyboard("{ArrowDown}");
  await waitFor(() => expect(orders).toEqual([["Hymn", "Song", "Dress"]]));
  await userEvent.click(await screen.findByRole("button", { name: /^Undo deleting .*Song/ }));
  const rows = [...document.querySelectorAll("[data-question]")];
  expect(rows.map((row) => row.getAttribute("data-question"))).toEqual(["Hymn", "Song", "Dress"]);
});

it("puts a deleted question, or choice, back where it was and sends nothing", async () => {
  const writes: string[] = [];
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") !== "GET") writes.push(`${init?.method} ${url}`);
    return new Response(
      JSON.stringify(
        url.endsWith("/events") ? [{ id: "evt_1", name: "Ceremony" }] : { questions: [BUS] },
      ),
    );
  });
  render(() => (
    <>
      <QuestionsView weddingId="wed_1" tier="gold" canEdit canManage />
      <Toaster position="bottom-right" topLayer />
    </>
  ));

  const name = "Delete “Which bus?”";
  (await screen.findByRole("button", { name })).focus();
  await userEvent.keyboard("{Enter}");
  expect(screen.queryByText("Which bus?")).toBeNull();
  expect(screen.getByText("No questions yet")).toBeVisible();
  await userEvent.click(await screen.findByRole("button", { name: /^Undo deleting .*Which bus/ }));
  await waitFor(() => expect(screen.getByRole("button", { name })).toHaveFocus());

  await userEvent.click(screen.getByRole("button", { name: "Edit “Which bus?”" }));
  await userEvent.click(screen.getByRole("button", { name: "Delete choice “Early”" }));
  expect(screen.queryByRole("textbox", { name: "Words of “Early”" })).toBeNull();
  await userEvent.click(await screen.findByRole("button", { name: /^Undo deleting .*Early/ }));
  expect(await screen.findByRole("textbox", { name: "Words of “Early”" })).toHaveValue("Early");
  expect(writes).toEqual([]);
});
