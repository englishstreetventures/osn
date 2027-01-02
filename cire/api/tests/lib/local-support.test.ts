import { afterEach, describe, expect, it } from "bun:test";

import { localSupportBinding } from "../../src/lib/local-support";

let stopServer: (() => Promise<void>) | null = null;
afterEach(async () => {
  await stopServer?.();
  stopServer = null;
});

function serve(respond: () => Response) {
  const got: { method: string; path: string; type: string | null; body: unknown }[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      got.push({
        method: request.method,
        path: new URL(request.url).pathname,
        type: request.headers.get("content-type"),
        body: await request.json().catch(() => null),
      });
      return respond();
    },
  });
  stopServer = () => server.stop(true);
  return { origin: `http://127.0.0.1:${server.port}`, got };
}

describe("localSupportBinding", () => {
  it("binds nothing when SUPPORT_HTTP_URL is unset or blank", () => {
    expect(localSupportBinding({})).toBeNull();
    expect(localSupportBinding({ SUPPORT_HTTP_URL: "  " })).toBeNull();
  });

  it.each([
    "https://evil.example",
    "http://user:evil@127.0.0.1:8792",
    "http://evil.localhost:1355",
    "not a url, evil",
  ])("refuses %s, naming the variable and never the value", (value) => {
    let message = "";
    try {
      localSupportBinding({ SUPPORT_HTTP_URL: value });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("SUPPORT_HTTP_URL");
    expect(message).toContain("local Musubi support Worker");
    expect(message).not.toContain("evil");
  });

  it.each(["http://127.0.0.1:8792", "https://support.musubi.localhost"])(
    "takes the local origin %s",
    (value) => {
      expect(localSupportBinding({ SUPPORT_HTTP_URL: value })).not.toBeNull();
    },
  );

  it("posts each method to its own path, with its arguments, and answers what it is told", async () => {
    const local = serve(() => Response.json({ ok: false, error: "off" }));
    const binding = localSupportBinding({ SUPPORT_HTTP_URL: local.origin })!;
    const asker = { profile: "usr_a", sender: "host" } as const;
    const mine = { profile: "usr_a", ticket: "ticket_a" };
    const opening = {
      ...asker,
      sendKey: "key_a",
      text: "Help",
      about: { page: "guests" },
      begunAt: 1_000,
    };
    const again = { ...mine, sendKey: "key_b", text: "More" };
    const people = { people: [{ profile: "usr_a", before: 1_000 }] };
    const subjects = { ids: ["wed_a"] };
    const signedOut = {
      sender: "guest",
      sendKey: "key_c",
      text: "Help",
      about: { page: "invite" },
      replyTo: "guest@example.test",
    } as const;
    const answers = [
      await binding.open(opening),
      await binding.openSignedOut(signedOut),
      await binding.status(),
      await binding.list(asker),
      await binding.read(mine),
      await binding.writeAgain(again),
      await binding.close(mine),
      await binding.unread(asker),
      await binding.forgetPeople(people),
      await binding.forgetSubjects(subjects),
    ];
    expect(answers).toEqual(answers.map(() => ({ ok: false, error: "off" })));
    expect(local.got).toEqual(
      (
        [
          ["open", opening],
          ["openSignedOut", signedOut],
          ["status"],
          ["list", asker],
          ["read", mine],
          ["writeAgain", again],
          ["close", mine],
          ["unread", asker],
          ["forgetPeople", people],
          ["forgetSubjects", subjects],
        ] as const
      ).map(([method, ...input]) => ({
        method: "POST",
        path: `/cire/${method}`,
        type: "application/json",
        body: input,
      })),
    );
  });

  it("rejects an answer that is not 2xx", async () => {
    const local = serve(() => Response.json({ ok: true }, { status: 500 }));
    const binding = localSupportBinding({ SUPPORT_HTTP_URL: local.origin })!;
    await expect(binding.forgetSubjects({ ids: ["wed_a"] })).rejects.toThrow(
      "local Musubi support Worker: forgetSubjects answered 500",
    );
  });
});
