import { afterEach, expect, it, vi } from "vitest";

import { answerFor, EVENTS, GUESTS } from "./agent-tool-answers";
import { startOrganiserServer } from "./organiser-server";

afterEach(() => vi.restoreAllMocks());

it("records what each route answered in the order it was asked, whichever finishes first", async () => {
  const server = startOrganiserServer();
  let land = () => {};
  const landed = new Promise<void>((resolve) => (land = resolve));
  server.route = async (url) => {
    if (url.endsWith("/guests")) await landed;
    return answerFor(url);
  };
  const guests = fetch("/api/organiser/weddings/wed_a/guests");
  await fetch("/api/organiser/weddings/wed_a/events");
  land();
  await guests;

  expect(server.answered).toEqual([
    { request: "GET /api/organiser/weddings/wed_a/guests", status: 200, body: GUESTS },
    { request: "GET /api/organiser/weddings/wed_a/events", status: 200, body: EVENTS },
  ]);
});
