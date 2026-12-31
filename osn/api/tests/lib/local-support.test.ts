import { afterEach, describe, expect, it } from "vitest";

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

  it("posts each method to its own class's path, with its arguments, and answers what it is told", async () => {
    const local = serve(() => Response.json({ ok: false, error: "unavailable" }));
    const binding = localSupportBinding({ SUPPORT_HTTP_URL: local.origin })!;
    const page = { profiles: ["usr_a"], after: "ticket_a" };
    const gone = { profiles: ["usr_a"] };
    const answers = [
      await binding.forget(gone),
      await binding.exportRows(page),
      await binding.tidy(),
      await binding.health(),
    ];
    expect(answers).toEqual(answers.map(() => ({ ok: false, error: "unavailable" })));
    expect(local.got).toEqual(
      (
        [
          ["forget", [gone]],
          ["exportRows", [page]],
          ["tidy", []],
          ["health", []],
        ] as const
      ).map(([method, body]) => ({
        method: "POST",
        path: `/musubi/${method}`,
        type: "application/json",
        body,
      })),
    );
  });

  it("rejects an answer that is not 2xx", async () => {
    const local = serve(() => Response.json({ ok: true }, { status: 500 }));
    const binding = localSupportBinding({ SUPPORT_HTTP_URL: local.origin })!;
    await expect(binding.forget({ profiles: ["usr_a"] })).rejects.toThrow(
      "local Musubi support Worker: forget answered 500",
    );
  });
});
