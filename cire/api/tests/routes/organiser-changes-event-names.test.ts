import { beforeAll, describe, expect, it } from "bun:test";

import { changeRoutes } from "../test-helpers/change-routes";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const sheet = (name: string) =>
  ["Event Name,Start,Timezone", `${name},2026-09-18T16:00,Australia/Sydney`].join("\n");

describe("an event's name in the change history", () => {
  it.each([
    ["kept whole at 120 characters", "a".repeat(120), "a".repeat(120)],
    ["cut at 120 when longer", "a".repeat(121), `${"a".repeat(120)}…`],
    ["never cut inside a character", "🎉".repeat(121), `${"🎉".repeat(120)}…`],
  ])("is %s, and the event keeps its own", async (_, name, told) => {
    const { apply, history, read } = changeRoutes(auth);
    await apply({ eventsCsv: sheet(name) });
    const [added] = await history();
    expect(added!.summary.events).toEqual([{ name: told, change: "added" }]);
    expect((await read<{ name: string }[]>("/events")).map((event) => event.name)).toEqual([name]);

    await apply({ eventsCsv: sheet("Reception") });
    const [replaced] = await history();
    expect(replaced!.summary.events).toEqual([
      { name: "Reception", change: "added" },
      { name: told, change: "removed" },
    ]);
  });
});
