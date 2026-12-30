import { afterEach, expect, it, vi } from "vitest";

import { api } from "../../src/lib/api";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("keeps the text of an answer as text, a title that reads as a date included", async () => {
  const event = { id: "evt_1", title: "2030-06-01", startTime: "2030-06-01T10:00:00.000Z" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ event })),
  );
  const { data } = await api.events({ id: "evt_1" }).get();
  expect(data).toEqual({ event });
});
