import { afterEach, describe, expect, it } from "vitest";

import { localAiBinding } from "../../src/lib/local-ai";

let stopServer: (() => Promise<void>) | null = null;
afterEach(async () => {
  await stopServer?.();
  stopServer = null;
});

function serve(respond: () => Response) {
  const got: { method: string; path: string; body: unknown }[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      got.push({
        method: request.method,
        path: new URL(request.url).pathname,
        body: await request.json().catch(() => null),
      });
      return respond();
    },
  });
  stopServer = () => server.stop(true);
  return { origin: `http://127.0.0.1:${server.port}`, got };
}

describe("localAiBinding", () => {
  it("binds nothing when AI_HTTP_URL is unset or blank", () => {
    expect(localAiBinding({})).toBeNull();
    expect(localAiBinding({ AI_HTTP_URL: "  " })).toBeNull();
  });

  it.each([
    "https://evil.example",
    "http://127.0.0.1.evil.example:4595",
    "http://user:evil@127.0.0.1:4595",
    "http://127.0.0.1:4595/evil",
    "http://127.0.0.1:4595/?to=evil",
    "ftp://127.0.0.1:4595",
    "https://worker.localhost.evil.example",
    "http://evil.localhost:1355",
    "not a url, evil",
  ])("refuses %s, naming the variable and never the value", (value) => {
    let message = "";
    try {
      localAiBinding({ AI_HTTP_URL: value });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("AI_HTTP_URL");
    expect(message).toContain("local Musubi AI Worker");
    expect(message).not.toContain("evil");
  });

  it.each(["http://127.0.0.1:4595", "http://localhost:4595/", "https://worker.localhost"])(
    "takes the loopback origin %s",
    (value) => {
      expect(localAiBinding({ AI_HTTP_URL: value })).not.toBeNull();
    },
  );

  it("posts each method to its own class's path, with its arguments, and answers what it is told", async () => {
    const local = serve(() => Response.json({ ok: false, error: "ai_off" }));
    const binding = localAiBinding({ AI_HTTP_URL: local.origin })!;
    const approve = { wallet: "w", product: "cire", profile: "usr_a", monthlyLimit: 5 } as const;
    const page = { wallet: null, profiles: ["usr_a"], after: null };
    const gone = { wallets: ["w"], profiles: [] };
    const answers = [
      await binding.openWallet({ wallet: "w" }),
      await binding.approve(approve),
      await binding.forget(gone),
      await binding.exportRows(page),
      await binding.tidy(),
      await binding.health(),
    ];
    expect(answers).toEqual(answers.map(() => ({ ok: false, error: "ai_off" })));
    expect(local.got).toEqual([
      { method: "POST", path: "/account/openWallet", body: [{ wallet: "w" }] },
      { method: "POST", path: "/account/approve", body: [approve] },
      { method: "POST", path: "/account/forget", body: [gone] },
      { method: "POST", path: "/account/exportRows", body: [page] },
      { method: "POST", path: "/account/tidy", body: [] },
      { method: "POST", path: "/account/health", body: [] },
    ]);
  });

  it("rejects an answer that is not 2xx", async () => {
    const local = serve(() => Response.json({ ok: true }, { status: 500 }));
    const binding = localAiBinding({ AI_HTTP_URL: local.origin })!;
    await expect(binding.health()).rejects.toThrow("local Musubi AI Worker: health answered 500");
  });
});
