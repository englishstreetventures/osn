import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CireSupportCalls, MusubiSupportCalls } from "@musubi/support/contract";
import { DEV_APPS, devUrls } from "@shared/dev-urls";
import { Effect, type Schema } from "effect";

import { askWorker } from "../../../../cire/api/src/lib/ask-worker";
import { localSupportBinding } from "../../../../cire/api/src/lib/local-support";
import {
  SupportDoneAnswer,
  SupportListAnswer,
  SupportOpenAnswer,
  SupportOpenSignedOutAnswer,
  SupportReadAnswer,
  SupportStatusAnswer,
  SupportUnreadAnswer,
} from "../../../../cire/api/src/lib/support-worker";
import { WorkerDone } from "../../../../osn/api/src/lib/ask-worker";
import { localSupportBinding as osnBinding } from "../../../../osn/api/src/lib/local-support";
import { SupportExportAnswer } from "../../../../osn/api/src/services/support-account";
import { createAccessStandIn, OPERATOR } from "../../src/access";
import { type Bridge, type Bridged, startBridge } from "../../src/bridge";
import { readConfig } from "../../src/config";
import {
  type InboxInit,
  type LocalSupport,
  SECRET_HEADER,
  startLocalSupport,
  TOKEN_HEADER,
} from "../../src/runner";
import { ownerAt, ROUTES, TEXT_FIELD } from "./support/inbox";
import { OK } from "./support/scenario";
import { now } from "./support/time";

setDefaultTimeout(120_000);

const states: string[] = [];
const newState = () => {
  const state = mkdtempSync(join(tmpdir(), "local-support-bridge-"));
  states.push(state);
  return state;
};

let support: LocalSupport;
let bridge: Bridge;

beforeAll(async () => {
  support = await startLocalSupport({}, { stateDir: newState() });
  bridge = startBridge(support, 0);
});

afterAll(async () => {
  await bridge?.stop();
  await support?.stop();
  for (const state of states) rmSync(state, { recursive: true, force: true });
});

const post = (at: Bridge, path: string, body: unknown = [], headers: Record<string, string> = {}) =>
  fetch(`${at.url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

interface Seen {
  readonly calls: { readonly to: string; readonly method: string; readonly args: unknown[] }[];
  readonly inbox: { readonly path: string; readonly init: InboxInit; readonly token?: string }[];
}

const recording = async (): Promise<{ readonly seen: Seen; readonly bridged: Bridged }> => {
  const seen: Seen = { calls: [], inbox: [] };
  const recorder = (to: string) => ({
    attempt: async (method: string, ...args: readonly unknown[]) => {
      seen.calls.push({ to, method, args: [...args] });
      return { answer: { ok: true, from: to } };
    },
  });
  const bridged: Bridged = {
    cire: recorder("cire"),
    musubi: recorder("musubi"),
    access: await createAccessStandIn(),
    inbox: async (path, init = {}, token) => {
      seen.inbox.push({ path, init, ...(token === undefined ? {} : { token }) });
      return new Response("a page", {
        status: 303,
        headers: { location: "/tickets/ticket_1", "x-from": "the inbox" },
      });
    },
  };
  return { seen, bridged };
};

const withRecorder = async (body: (at: Bridge, seen: Seen, bridged: Bridged) => Promise<void>) => {
  const { seen, bridged } = await recording();
  const at = startBridge(bridged, 0);
  try {
    await body(at, seen, bridged);
  } finally {
    await at.stop();
  }
};

const SHARED = [
  "open",
  "openSignedOut",
  "list",
  "read",
  "writeAgain",
  "close",
  "unread",
  "status",
] as const satisfies readonly (keyof CireSupportCalls & keyof MusubiSupportCalls)[];
const CIRE_ONLY = [
  "raiseLimit",
  "limit",
  "forgetPeople",
  "forgetSubjects",
] as const satisfies readonly Exclude<keyof CireSupportCalls, keyof MusubiSupportCalls>[];
const MUSUBI_ONLY = ["exportRows", "forget", "tidy", "health"] as const satisfies readonly Exclude<
  keyof MusubiSupportCalls,
  keyof CireSupportCalls
>[];

const ON_CIRE = [...SHARED, ...CIRE_ONLY].map((method) => `/cire/${method}`);
const ON_MUSUBI = [...SHARED, ...MUSUBI_ONLY].map((method) => `/musubi/${method}`);

describe("the bridge's two classes", () => {
  test("carries a call's arguments to its own class, and the answer back", () =>
    withRecorder(async (at, seen) => {
      const cire = await post(at, "/cire/read", [{ profile: "usr_1", ticket: "ticket_1" }]);
      const musubi = await post(at, "/musubi/tidy");
      expect(await cire.json()).toEqual({ ok: true, from: "cire" });
      expect(await musubi.json()).toEqual({ ok: true, from: "musubi" });
      expect(seen.calls).toEqual([
        { to: "cire", method: "read", args: [{ profile: "usr_1", ticket: "ticket_1" }] },
        { to: "musubi", method: "tidy", args: [] },
      ]);
      expect(seen.inbox).toEqual([]);
    }));

  test("reaches every method of each class of the running Worker by its own path", async () => {
    const paths = [...ON_CIRE, ...ON_MUSUBI];
    const answers = await Promise.all(
      paths.map(async (path) => {
        const response = await post(bridge, path, [null]);
        return [path, response.status, typeof ((await response.json()) as { ok?: unknown }).ok];
      }),
    );
    expect(answers).toEqual(paths.map((path) => [path, 200, "boolean"]));
  });

  test("answers 404 to a method of the other class, and to a name that is none, and passes neither on", () =>
    withRecorder(async (at, seen) => {
      const paths = [
        ...MUSUBI_ONLY.map((method) => `/cire/${method}`),
        ...CIRE_ONLY.map((method) => `/musubi/${method}`),
        "/cire",
        "/cire/",
        "/cire/constructor",
        "/cire/fetch",
        "/musubi",
        "/musubi/forget/more",
      ];
      const statuses = await Promise.all(
        paths.map(async (path) => [path, (await post(at, path, [{}])).status]),
      );
      expect(statuses).toEqual(paths.map((path) => [path, 404]));
      expect((await fetch(`${at.url}/musubi/health`)).status).toBe(404);
      expect(seen).toEqual({ calls: [], inbox: [] });
    }));

  test("answers 415 to a body that is not JSON by its type, and 400 to one that is no list", () =>
    withRecorder(async (at, seen) => {
      const typed = await post(at, "/musubi/health", [], { "content-type": "text/plain" });
      expect(typed.status).toBe(415);
      expect((await post(at, "/musubi/health", {})).status).toBe(400);
      const broken = await fetch(`${at.url}/musubi/health`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "not json",
      });
      expect(broken.status).toBe(400);
      expect(seen.calls).toEqual([]);
    }));

  test("answers 500 with none of its words when the Worker throws", async () => {
    const failing = { attempt: async () => ({ threw: "ticket_secret is locked" }) };
    const { bridged } = await recording();
    const broken = startBridge({ ...bridged, cire: failing, musubi: failing }, 0);
    try {
      const response = await post(broken, "/musubi/health");
      expect(response.status).toBe(500);
      expect(await response.text()).toBe("the Musubi support Worker failed the call");
    } finally {
      await broken.stop();
    }
  });
});

const decoded = <Answer>(call: () => Promise<unknown>, answer: Schema.Codec<Answer>) =>
  Effect.runPromise(askWorker(call, answer, 30_000));

describe("osn-api's local binding, over the bridge", () => {
  test("exports a person's tickets and then forgets them, and each answer is one osn-api takes", async () => {
    const cire = localSupportBinding({ SUPPORT_HTTP_URL: bridge.url })!;
    const osn = osnBinding({ SUPPORT_HTTP_URL: bridge.url })!;
    const profile = "usr_osn_bridge";
    const begunAt = now();
    const opened = await decoded(
      () =>
        cire.open({
          profile,
          sender: "host",
          sendKey: "key_osn_bridge",
          text: "The guest list is empty.",
          about: { page: "guests" },
          begunAt,
        }),
      SupportOpenAnswer,
    );
    if (!opened.ok) throw new Error(`open answered ${opened.error}`);

    const rows = (after?: string) =>
      decoded(
        () => osn.exportRows({ profiles: [profile], ...(after === undefined ? {} : { after }) }),
        SupportExportAnswer,
      );
    expect(await rows()).toEqual({
      ok: true,
      tickets: [
        {
          reference: opened.reference,
          product: "cire",
          sender: "host",
          profile,
          replyTo: null,
          status: "new",
          about: { page: "guests" },
          createdAt: begunAt,
          lastMessageAt: expect.any(Number),
          readAt: null,
          messages: [
            {
              author: "customer",
              text: "The guest list is empty.",
              createdAt: expect.any(Number),
            },
          ],
        },
      ],
      next: null,
    });
    expect(await rows(opened.id)).toEqual({ ok: true, tickets: [], next: null });
    expect(await decoded(() => osn.forget({ profiles: [profile] }), WorkerDone)).toEqual(OK);
    expect(await rows()).toEqual({ ok: true, tickets: [], next: null });
    expect(await decoded(() => osn.health(), WorkerDone)).toEqual(OK);
    expect(await decoded(() => osn.tidy(), WorkerDone)).toEqual(OK);
  });
});

describe("cire-api's local binding, over the bridge", () => {
  const PROFILE = "usr_bridge";
  const WEDDING = { id: "wed_bridge", name: "Ana and Ben" };

  test("carries a guest's ticket, sent twice, and the day's status, and each answer is one cire-api takes", async () => {
    const cire = localSupportBinding({ SUPPORT_HTTP_URL: bridge.url })!;
    const opening = {
      sendKey: "00000000-0000-4000-8000-000000000004",
      sender: "guest",
      text: "The page will not load.",
      about: { page: "invite", subject: WEDDING },
      replyTo: "guest@example.test",
    } as const;
    const open = () => decoded(() => cire.openSignedOut(opening), SupportOpenSignedOutAnswer);
    const first = await open();
    expect(first).toEqual({ ok: true, reference: expect.stringMatching(/^CS-/) });
    expect(await open()).toEqual(first);
    expect(await decoded(() => cire.status(), SupportStatusAnswer)).toEqual({
      ok: true,
      signedOutFull: false,
    });
  });

  test("carries a host's ticket from opening to forgetting, and each answer is one cire-api takes", async () => {
    const cire = localSupportBinding({ SUPPORT_HTTP_URL: bridge.url })!;
    const owner = ownerAt(support.inbox, () => support.access.token());
    const host = { profile: PROFILE, sender: "host" } as const;
    const list = () => decoded(() => cire.list(host), SupportListAnswer);
    const begunAt = now();

    const opened = await decoded(
      () =>
        cire.open({
          ...host,
          sendKey: "key_bridge",
          text: "The guest list is empty.",
          about: { page: "guests", subject: WEDDING, reason: "plan_full" },
          replyTo: "host@example.test",
          begunAt,
        }),
      SupportOpenAnswer,
    );
    if (!opened.ok) throw new Error(`open answered ${opened.error}`);
    const mine = { profile: PROFILE, ticket: opened.id };

    const page = await owner.open(ROUTES.ticket(opened.id));
    await owner.press(page, ROUTES.answerTicket(opened.id), { [TEXT_FIELD]: "It is back." });
    const answered = await list();
    const unread = await decoded(() => cire.unread(host), SupportUnreadAnswer);
    const read = await decoded(() => cire.read(mine), SupportReadAnswer);
    const wrote = await decoded(
      () => cire.writeAgain({ ...mine, sendKey: "key_bridge_2", text: "Thank you." }),
      SupportDoneAnswer,
    );
    const closed = await decoded(() => cire.close(mine), SupportDoneAnswer);
    const forgotSubject = await decoded(
      () => cire.forgetSubjects({ ids: [WEDDING.id] }),
      SupportDoneAnswer,
    );
    const after = await list();
    const forgotPerson = await decoded(
      () => cire.forgetPeople({ people: [{ profile: PROFILE, before: begunAt }] }),
      SupportDoneAnswer,
    );

    const ticket = {
      id: opened.id,
      reference: opened.reference,
      sender: "host",
      status: "answered",
      about: { page: "guests", subject: WEDDING, reason: "plan_full" },
      createdAt: begunAt,
      lastMessageAt: expect.any(Number),
    } as const;
    const message = (author: "customer" | "support", text: string) => ({
      id: expect.any(String),
      author,
      text,
      createdAt: expect.any(Number),
    });
    const without = { page: "guests", reason: "plan_full" } as const;
    expect(answered).toEqual({ ok: true, tickets: [{ ...ticket, unread: true }] });
    expect(unread).toEqual({ ok: true, count: 1 });
    expect(read).toEqual({
      ok: true,
      ticket,
      messages: [
        message("customer", "The guest list is empty."),
        message("support", "It is back."),
      ],
    });
    expect([wrote, closed, forgotSubject, forgotPerson]).toEqual([OK, OK, OK, OK]);
    expect(after).toEqual({
      ok: true,
      tickets: [{ ...ticket, status: "closed", about: without, unread: false }],
    });
    expect(await list()).toEqual({ ok: true, tickets: [] });
    expect(await decoded(() => cire.read(mine), SupportReadAnswer)).toEqual({
      ok: false,
      error: "not_found",
    });
  });
});

describe("the bridge's inbox", () => {
  const claimsOf = (token = "") =>
    JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8") || "{}") as {
      readonly email?: string;
    };

  test("passes every other path on with a token for the owner, and gives the answer back without following it", () =>
    withRecorder(async (at, seen) => {
      const response = await fetch(`${at.url}/tickets/ticket_1?from=list`, { redirect: "manual" });
      expect([response.status, await response.text()]).toEqual([303, "a page"]);
      expect(response.headers.get("location")).toBe("/tickets/ticket_1");
      expect(response.headers.get("x-from")).toBe("the inbox");
      expect(seen.inbox.map(({ path, init }) => [path, init.method, init.body])).toEqual([
        ["/tickets/ticket_1?from=list", "GET", null],
      ]);
      expect(claimsOf(seen.inbox[0]?.token).email).toBe(OPERATOR);
      expect(seen.calls).toEqual([]);
    }));

  test("passes a form and its Origin through for the Worker to judge, whatever the Origin is", () =>
    withRecorder(async (at, seen) => {
      const origins = ["http://localhost:8792", "null", "https://evil.test"];
      for (const origin of origins) {
        await fetch(`${at.url}/search`, {
          method: "POST",
          redirect: "manual",
          headers: { origin, "content-type": "application/x-www-form-urlencoded" },
          body: "term=CS-222222",
        });
      }
      expect(
        seen.inbox.map(({ path, init }) => ({
          path,
          method: init.method,
          origin: init.headers?.origin,
          type: init.headers?.["content-type"],
          body: Buffer.from(init.body ?? "").toString("utf8"),
        })),
      ).toEqual(
        origins.map((origin) => ({
          path: "/search",
          method: "POST",
          origin,
          type: "application/x-www-form-urlencoded",
          body: "term=CS-222222",
        })),
      );
    }));

  test("passes on no token a request brings, and gives it the owner's in its place", () =>
    withRecorder(async (at, seen, { access }) => {
      const brought = await access.token("someone@example.test");
      await fetch(`${at.url}/`, { redirect: "manual", headers: { [TOKEN_HEADER]: brought } });
      const [asked] = seen.inbox;
      expect(
        Object.keys(asked?.init.headers ?? {}).map((name) => name.toLowerCase()),
      ).not.toContain(TOKEN_HEADER.toLowerCase());
      expect(claimsOf(asked?.token).email).toBe(OPERATOR);
    }));
});

const statusOf = (
  at: Bridge,
  [method, path]: readonly [string, string],
  headers: Readonly<Record<string, string>>,
): Promise<number> =>
  new Promise((resolve, reject) => {
    const socket = connect(at.port, "127.0.0.1");
    let answer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      answer += chunk;
      const status = /^HTTP\/1\.1 (\d{3}) /.exec(answer)?.[1];
      if (status === undefined) return;
      resolve(Number(status));
      socket.destroy();
    });
    socket.on("error", reject);
    const sent = {
      Host: `127.0.0.1:${at.port}`,
      "Content-Type": "application/json",
      ...(method === "POST" ? { "Content-Length": "2" } : {}),
      Connection: "close",
      ...headers,
    };
    const lines = Object.entries(sent).map(([name, value]) => `${name}: ${value}`);
    const body = method === "POST" ? "[]" : "";
    socket.write(`${method} ${path} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n${body}`);
  });

test("a path that starts with two slashes reaches the inbox as it is, and names no other host", async () => {
  const PATHS = ["//", "//evil.test/tickets?from=list"];
  await withRecorder(async (at, seen) => {
    for (const path of PATHS) expect(await statusOf(at, ["GET", path], {})).toBe(303);
    expect(seen.inbox.map(({ path }) => path)).toEqual(PATHS);
  });
  const unknown = await statusOf(bridge, ["GET", "/no-such-page"], {});
  for (const path of PATHS) {
    expect([path, await statusOf(bridge, ["GET", path], {})]).toEqual([path, unknown]);
  }
});

describe("the bridge's refusals", () => {
  const PLACES = [
    ["POST", "/cire/status"],
    ["POST", "/musubi/health"],
    ["GET", "/"],
    ["POST", "/tickets/ticket_1/answer"],
    ["GET", "/style.css"],
  ] as const;

  const LOCAL = {
    Host: "support.musubi.localhost",
    "X-Forwarded-For": "127.0.0.1",
    "X-Forwarded-Host": "support.musubi.localhost",
  };

  test.each([
    ["a Host that is not loopback", { Host: "evil.test" }],
    ["a Host that only starts with a loopback name", { Host: "127.0.0.1.evil.test" }],
    ["a proxy's word for another machine", { "X-Forwarded-For": "192.168.1.20" }],
    ["another machine behind a loopback one", { "X-Forwarded-For": "127.0.0.1, 192.168.1.20" }],
    ["a proxy's name that is not local", { "X-Forwarded-Host": "support.example.test" }],
  ])("answers 403 on every path to %s, and passes nothing on", async (_what, headers) => {
    await withRecorder(async (at, seen) => {
      const statuses = await Promise.all(PLACES.map((place) => statusOf(at, place, headers)));
      expect(statuses).toEqual(PLACES.map(() => 403));
      expect(seen).toEqual({ calls: [], inbox: [] });
    });
  });

  test("takes what portless passes on from this machine, on every path", () =>
    withRecorder(async (at, seen) => {
      const statuses = await Promise.all(PLACES.map((place) => statusOf(at, place, LOCAL)));
      expect(statuses).toEqual([200, 200, 303, 303, 303]);
      expect([seen.calls.length, seen.inbox.length]).toEqual([2, 3]);
    }));

  test("answers 403 to an Origin on the two classes alone", () =>
    withRecorder(async (at, seen) => {
      const statuses = await Promise.all(
        PLACES.map((place) => statusOf(at, place, { Origin: "http://localhost:8792" })),
      );
      expect(statuses).toEqual([403, 403, 303, 303, 303]);
      expect(seen.calls).toEqual([]);
    }));
});

test("a second start on the same folder keeps the database and applies no migration again", async () => {
  const state = newState();
  const kept = "SELECT kind, day, cap FROM limits";
  const before = await startLocalSupport({}, { stateDir: state });
  try {
    expect(before.applied.length).toBeGreaterThan(0);
    await before.db
      .prepare(
        "INSERT INTO limits (kind, day, cap, raised_at) VALUES ('cire_mail', '2026-12-30', 5, 1)",
      )
      .run();
  } finally {
    await before.stop();
  }
  const after = await startLocalSupport({}, { stateDir: state });
  try {
    expect(after.applied).toEqual([]);
    expect((await after.db.prepare(kept).all()).results).toEqual([
      { kind: "cire_mail", day: "2026-12-30", cap: 5 },
    ]);
  } finally {
    await after.stop();
  }
});

test("the Worker's own port, which the bridge does not guard, answers neither a class nor the inbox without the boot's secret, whatever Worker a request names", async () => {
  const ask = (asked: object, secret?: string) =>
    fetch(support.origin, {
      method: "POST",
      headers: secret === undefined ? {} : { [SECRET_HEADER]: secret },
      body: JSON.stringify(asked),
    });
  const call = { call: { binding: "MUSUBI", method: "health", args: [] } };
  const page = { inbox: { url: "http://localhost:8792/", method: "GET", headers: {}, body: null } };
  const refusals = await Promise.all([
    ask(call),
    ask(call, "0".repeat(64)),
    ask(page),
    ask(page, "0".repeat(64)),
  ]);
  expect(refusals.map(({ status }) => status)).toEqual([403, 403, 403, 403]);

  const named = await Promise.all(
    ["support", "musubi-support", "caller", "email"].map(async (worker) => {
      const response = await fetch(support.origin, { headers: { "MF-Route-Override": worker } });
      return [worker, response.status];
    }),
  );
  expect(named).toEqual([
    ["support", 404],
    ["musubi-support", 404],
    ["caller", 403],
    ["email", 404],
  ]);
  expect((await support.musubi.attempt("health")) satisfies object).toHaveProperty("answer");
});

describe("the command", () => {
  const PORT = DEV_APPS["@tools/local-support"].port;

  test("listens where dev-env says it does when nothing else names a port", () => {
    expect(readConfig({}).port).toBe(PORT);
    expect(readConfig({ PORT: "4123" }).port).toBe(4123);
    expect(readConfig({ PORT: "4123", SUPPORT_LOCAL_PORT: "0" }).port).toBe(0);
  });

  test("gives the Worker the inbox's own dev URL and the dev URLs its emails link to, with portless and without", () => {
    const portless = { PORTLESS_URL: "https://feat.support.musubi.localhost" };
    const behind = devUrls("@tools/local-support", portless);
    expect(readConfig(portless).variablesOn(4123)).toEqual({
      SUPPORT_INBOX_ORIGIN: "https://feat.support.musubi.localhost",
      SUPPORT_HOST_HELP_URL: `${behind["@cire/host"]}/#/help`,
      SUPPORT_VENDOR_HELP_URL: `${behind["@cire/vendor"]}/#/help`,
      SUPPORT_ACCOUNT_HELP_URL: `${behind["@musubi/social"]}/`,
    });
    expect(readConfig({}).variablesOn(PORT).SUPPORT_INBOX_ORIGIN).toBe(
      devUrls("@tools/local-support", {})["@tools/local-support"],
    );
    expect(readConfig({}).variablesOn(4123).SUPPORT_INBOX_ORIGIN).toBe("http://localhost:4123");
  });

  const spawn = (env: Record<string, string>) =>
    Bun.spawn(["bun", "--no-env-file", "src/main.ts"], {
      cwd: join(import.meta.dir, "../.."),
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        TMPDIR: tmpdir(),
        ...env,
      },
      stdout: "ignore",
      stderr: "pipe",
    });

  test("serves both classes and the inbox until it is told to stop", async () => {
    const child = spawn({ SUPPORT_LOCAL_PORT: "0", SUPPORT_LOCAL_STATE: newState() });
    const listening = Promise.withResolvers<string>();
    // WARNING: read the child's output to its end; leaving the loop closes the pipe, and its next line would kill it.
    const reading = (async () => {
      const decoder = new TextDecoder();
      let said = "";
      for await (const chunk of child.stderr) {
        said += decoder.decode(chunk, { stream: true });
        const [, at] = /on (http:\S+)\n/.exec(said) ?? [];
        if (at !== undefined) listening.resolve(at);
      }
      listening.reject(new Error(`the command ended before it listened: ${said}`));
    })();
    let url = "";
    try {
      url = await listening.promise;
      for (const path of ["/cire/status", "/musubi/health"]) {
        const answer = await fetch(`${url}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "[]",
        });
        expect([path, answer.status]).toEqual([path, 200]);
      }
      expect((await fetch(url)).status).not.toBe(403);
    } finally {
      child.kill("SIGTERM");
    }
    await child.exited;
    await reading;
    await expect(fetch(url)).rejects.toThrow();
  });

  test.each(["abc", "70000", "-1", "0x50"])("refuses the port %s and names it", async (port) => {
    const child = spawn({ SUPPORT_LOCAL_PORT: port, SUPPORT_LOCAL_STATE: newState() });
    expect(await child.exited).toBe(1);
    expect(await new Response(child.stderr).text()).toContain("SUPPORT_LOCAL_PORT");
  });
});
