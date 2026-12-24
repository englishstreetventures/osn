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

  it.each([
    ["a soft hyphen", 0x00ad],
    ["the Arabic letter mark", 0x061c],
    ["a zero-width space", 0x200b],
    ["a right-to-left mark", 0x200f],
    ["an override", 0x202e],
    ["a word joiner", 0x2060],
    ["an isolate", 0x2066],
    ["the end of an isolate", 0x2069],
    ["a zero-width no-break space", 0xfeff],
  ])("is stored without %s", async (_name, code) => {
    const { status, name } = await write(`${char(code)}Ama${char(code)} & Jonah${char(code)}`);
    expect(status).toBeLessThan(300);
    expect(name).toBe("Ama & Jonah");
  });

  it.each([
    ["a zero-width space", 0x200b],
    ["a joiner", 0x200d],
    ["a blank letter", 0x3164],
  ])("is refused when it is only %s", async (_name, code) => {
    expect((await write(char(code))).status).toBe(400);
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

describe("a stored name that shows nothing", () => {
  const withName = (stored: string) => {
    const built = build();
    built.db
      .update(weddings)
      .set({ displayName: stored })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    return built;
  };

  it.each([
    ["NUL", 0],
    ["a zero-width space", 0x200b],
  ])("stays as it is, and lets another setting save, when it is %s", async (_, code) => {
    const { send, nameOf } = withName(char(code));
    const res = await send("PUT", SETTINGS, { displayName: char(code), guestCountEstimate: 90 });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { wedding: object }).wedding).toMatchObject({
      displayName: char(code),
      guestCountEstimate: 90,
    });
    expect(nameOf(BOOTSTRAP_WEDDING_ID)).toBe(char(code));
  });

  it.each([
    ["stored", ` ${char(0x200b)}\n`, char(0x200b)],
    ["sent", char(0x200b), ` ${char(0x200b)}\n`],
  ])("is the same name when the %s one has space round it", async (_, stored, sent) => {
    const { send, nameOf } = withName(stored);
    const res = await send("PUT", SETTINGS, { displayName: sent, guestCountEstimate: 90 });
    expect(res.status).toBe(200);
    expect(nameOf(BOOTSTRAP_WEDDING_ID)).toBe(stored);
  });

  it("gives way to a real name, and to no other that shows nothing", async () => {
    const { db, send, nameOf } = withName(char(0));
    const refused = await send("PUT", SETTINGS, {
      displayName: char(0x200b),
      guestCountEstimate: 90,
    });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "Missing or invalid fields" });
    expect(db.select().from(weddings).get()!.guestCountEstimate).toBeNull();
    expect((await send("PUT", SETTINGS, { displayName: "Ama & Jonah" })).status).toBe(200);
    expect(nameOf(BOOTSTRAP_WEDDING_ID)).toBe("Ama & Jonah");
  });
});
