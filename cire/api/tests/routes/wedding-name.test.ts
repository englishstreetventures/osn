import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, weddings } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { MAX_DISPLAY_NAME } from "../../src/lib/slug";
import { appRequest } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const SETTINGS = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/settings`;
const char = (code: number) => String.fromCodePoint(code);

let auth: OsnTestAuth;
let bearer: string;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  bearer = await auth.sign("usr_dev_bootstrap_owner");
});

function build() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const app = createApp(db, {
    osnTestKey: auth.key,
    weddingCreateLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
  });
  const send = (method: string, path: string, body: object) =>
    appRequest(app, path, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    });
  const nameOf = (id: string) =>
    db.select().from(weddings).where(eq(weddings.id, id)).get()!.displayName;
  return { db, send, nameOf };
}

const doors: [string, (displayName: string) => Promise<{ status: number; name: string | null }>][] =
  [
    [
      "a new wedding",
      async (displayName) => {
        const { db, send } = build();
        const res = await send("POST", "/api/organiser/weddings", { displayName });
        const made = db
          .select()
          .from(weddings)
          .all()
          .find((w) => w.id !== BOOTSTRAP_WEDDING_ID);
        return { status: res.status, name: made?.displayName ?? null };
      },
    ],
    [
      "the settings",
      async (displayName) => {
        const { send, nameOf } = build();
        const res = await send("PUT", SETTINGS, { displayName });
        return { status: res.status, name: nameOf(BOOTSTRAP_WEDDING_ID) };
      },
    ],
  ];

describe.each(doors)("a wedding's name, through %s", (_, write) => {
  it.each([
    ["CR LF", "\r\n"],
    ["LF", "\n"],
    ["NUL", char(0)],
    ["ESC", char(0x1b)],
    ["DEL", char(0x7f)],
    ["NEL", char(0x85)],
    ["the line separator", char(0x2028)],
    ["the paragraph separator", char(0x2029)],
    ["a run of them", `\r\n${char(0)}${char(0x2028)}`],
  ])("is stored on one line, with a space for %s", async (_name, gap) => {
    const { status, name } = await write(`Ama${gap}Bcc: x@example.test`);
    expect(status).toBeLessThan(300);
    expect(name).toBe("Ama Bcc: x@example.test");
  });

  it("keeps the characters that join letters and emoji", async () => {
    const family = ["👩", "👩", "👧"].join(char(0x200d));
    expect((await write(` Ama & Zoë ${family}\n`)).name).toBe(`Ama & Zoë ${family}`);
  });

  it("is refused when nothing else is left", async () => {
    expect((await write(`\n${char(0)}\r`)).status).toBe(400);
  });

  it("is measured as it will be stored", async () => {
    const longest = "a".repeat(MAX_DISPLAY_NAME);
    expect((await write(`${longest}\n\n`)).name).toBe(longest);
    expect((await write(`${longest}\na`)).status).toBe(400);
  });
});

describe("a stored name that holds a line break", () => {
  it("does not stop another setting from saving, sent back or left out", async () => {
    const { db, send, nameOf } = build();
    const odd = "Ama\r\n& Jonah";
    db.update(weddings)
      .set({ displayName: odd })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();

    expect((await send("PUT", SETTINGS, { guestCountEstimate: 80 })).status).toBe(200);
    expect(nameOf(BOOTSTRAP_WEDDING_ID)).toBe(odd);

    const res = await send("PUT", SETTINGS, { displayName: odd, guestCountEstimate: 90 });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { wedding: object }).wedding).toMatchObject({
      displayName: "Ama & Jonah",
      guestCountEstimate: 90,
    });
  });
});
