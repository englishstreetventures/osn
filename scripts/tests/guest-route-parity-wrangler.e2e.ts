import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  referenceEnv,
  startOnFreePort,
  startRelay,
  type RelayedCall,
  type Start,
} from "../guest-route-parity";
import { CI_USER_AGENT } from "../smoke-check";

const ROOT = join(import.meta.dir, "..", "..");
const CHILD = join(ROOT, "scripts", "guest-route-parity-reference.js");
const INVITES = join(ROOT, "cire", "invites");
const FIXTURE = join(import.meta.dir, "fixtures", "parity-worker", "worker");
const ARTIFACT = join(ROOT, "test-artifacts", "guest-route-parity-wrangler.json");

const TEST_MS = 60_000;
const START_MS = 45_000;

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly body: string;
  readonly userAgent: string | null;
  readonly contentType: string | null;
  readonly fixture: string | null;
  readonly cfWorker: boolean;
  readonly parityHeaders: readonly string[];
}

const artifact: Record<string, unknown> = {};
const scratches: string[] = [];
const stops: (() => void)[] = [];

const scrub = (text: string): string => {
  let out = text.replaceAll(/(127\.0\.0\.1|localhost):\d+/g, "$1:<port>");
  for (const dir of scratches) out = out.replaceAll(dir, "<scratch>");
  return out;
};

afterAll(() => {
  for (const stop of stops) stop();
  mkdirSync(dirname(ARTIFACT), { recursive: true });
  writeFileSync(ARTIFACT, `${scrub(JSON.stringify(artifact, null, 2))}\n`);
  for (const dir of scratches) rmSync(dir, { recursive: true, force: true });
});

function origin(answer: (request: Request, body: string) => Response): {
  readonly origin: string;
  readonly seen: Seen[];
} {
  const seen: Seen[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const body = await request.text();
      seen.push({
        method: request.method,
        path: url.pathname + url.search,
        body,
        userAgent: request.headers.get("user-agent"),
        contentType: request.headers.get("content-type"),
        fixture: request.headers.get("x-fixture"),
        cfWorker: request.headers.has("cf-worker"),
        parityHeaders: [...request.headers.keys()].filter((name) => name.startsWith("x-parity-")),
      });
      return answer(request, body);
    },
  });
  stops.push(() => void server.stop(true));
  return { origin: `http://127.0.0.1:${server.port}`, seen };
}

function fixture(edit: (config: Record<string, unknown>) => Record<string, unknown>): {
  readonly scratch: string;
  readonly config: string;
} {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "guest-route-parity-e2e-")));
  scratches.push(scratch);
  cpSync(FIXTURE, join(scratch, "worker"), { recursive: true });
  const config = join(scratch, "worker", "wrangler.json");
  const parsed = JSON.parse(readFileSync(config, "utf8")) as Record<string, unknown>;
  writeFileSync(config, JSON.stringify(edit(parsed), null, 2));
  mkdirSync(join(scratch, "home"));
  writeFileSync(join(scratch, "empty.env"), "");
  return { scratch, config };
}

interface Child {
  readonly port: number;
  readonly exited: Promise<number | null>;
  readonly gone: () => boolean;
  readonly output: () => string;
}

function spawnChild(
  port: number,
  scratch: string,
  config: string,
  relay: { readonly port: number; readonly token: string },
  apiOrigin: string,
): Child {
  const proc: ChildProcess = spawn(
    "node",
    [
      CHILD,
      "--config",
      config,
      "--port",
      String(port),
      "--relay-port",
      String(relay.port),
      "--api-origin",
      apiOrigin,
      "--persist",
      join(scratch, "state"),
      "--env-file",
      join(scratch, "empty.env"),
    ],
    {
      cwd: INVITES,
      env: referenceEnv(process.env, join(scratch, "home"), relay.token),
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  proc.stdout?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  proc.stderr?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  let gone = false;
  const exited = new Promise<number | null>((resolveExit) => {
    proc.on("close", (code) => {
      gone = true;
      resolveExit(code);
    });
    proc.on("error", () => {
      gone = true;
      resolveExit(-1);
    });
  });
  stops.push(() => {
    if (proc.pid === undefined || proc.exitCode !== null || proc.signalCode !== null) return;
    try {
      process.kill(-proc.pid, "SIGKILL");
    } catch {}
  });
  return { port, exited, gone: () => gone, output: () => output };
}

function child(
  scratch: string,
  config: string,
  relay: { readonly port: number; readonly token: string },
  apiOrigin: string,
): Promise<Child & { readonly ready: boolean }> {
  return startOnFreePort((port) => settled(spawnChild(port, scratch, config, relay, apiOrigin)));
}

async function settled(one: Child): Promise<Start<Child & { readonly ready: boolean }>> {
  const ready = await serving(one);
  const value = { ...one, ready };
  return !ready && one.gone() ? { value, exitOutput: one.output() } : { value };
}

function heldPort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer((socket) => socket.destroy());
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      stops.push(() => void server.close());
      resolvePort(typeof address === "object" && address !== null ? address.port : 0);
    });
  });
}

async function serving(one: Child): Promise<boolean> {
  const by = Date.now() + START_MS;
  while (Date.now() < by && !one.gone()) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const response = await fetch(`http://127.0.0.1:${one.port}/robots.txt`, {
        signal: AbortSignal.timeout(2_000),
      });
      // eslint-disable-next-line no-await-in-loop
      await response.arrayBuffer();
      if (response.ok) return true;
    } catch {}
    // eslint-disable-next-line no-await-in-loop
    await Bun.sleep(250);
  }
  return false;
}

describe("the reference on real Wrangler", () => {
  test(
    "PF34: the Worker's calls to cire-api arrive as the CI agent, with their method, body and query, and none of the relay's headers; a call elsewhere keeps the Worker's own; a compressed answer reads as JSON",
    async () => {
      const api = origin((request) => {
        const slug = new URL(request.url).pathname.endsWith("/resolve") ? "resolved" : "by-path";
        return new Response(Bun.gzipSync(JSON.stringify({ slug })), {
          headers: { "content-type": "application/json", "content-encoding": "gzip" },
        });
      });
      const other = origin(() => new Response("elsewhere"));
      const { scratch, config } = fixture((parsed) => ({
        ...parsed,
        vars: { API_ORIGIN: api.origin, OTHER_ORIGIN: other.origin },
      }));
      const relayed: RelayedCall[] = [];
      const token = randomBytes(24).toString("hex");
      const relay = startRelay(
        api.origin,
        token,
        (url, init) => fetch(url, init),
        () => (call) => relayed.push(call),
      );
      stops.push(relay.stop);
      const hadWrangler = existsSync(join(INVITES, ".wrangler"));
      const reference = await child(scratch, config, { port: relay.port, token }, api.origin);
      const { ready } = reference;
      artifact.pf34 = { ready, api: api.seen, other: other.seen, relayed };
      expect({ ready, log: ready ? "" : reference.output() }).toEqual({ ready: true, log: "" });

      const response = await fetch(`http://127.0.0.1:${reference.port}/subrequests`, {
        signal: AbortSignal.timeout(20_000),
      });
      const worker = (await response.json()) as unknown;
      artifact.pf34 = { ready, worker, api: api.seen, other: other.seen, relayed };
      expect(response.status).toBe(200);
      expect(worker).toEqual({
        get: { status: 200, body: { slug: "by-path" } },
        post: { status: 200, body: { slug: "resolved" } },
        other: { status: 200, body: "elsewhere" },
      });

      expect(api.seen.map((one) => `${one.method} ${one.path}`)).toEqual([
        "GET /api/invite/cire-wedding?from=get",
        "POST /api/invite/resolve?from=post",
      ]);
      for (const one of api.seen) {
        expect(one.userAgent).toBe(CI_USER_AGENT);
        expect(one.parityHeaders).toEqual([]);
        expect(one.cfWorker).toBe(false);
      }
      expect(api.seen[1]).toMatchObject({
        body: JSON.stringify({ slug: "cire-wedding" }),
        contentType: "application/json",
        fixture: "post",
      });
      expect(other.seen).toHaveLength(1);
      expect(other.seen[0]).toMatchObject({ method: "GET", path: "/other?from=worker" });
      expect(other.seen[0]?.fixture).toBe("other");
      expect(other.seen[0]?.parityHeaders).toEqual([]);
      expect(other.seen[0]?.userAgent).not.toBe(CI_USER_AGENT);
      expect(relayed.map((one) => `${one.method} ${one.path} ${one.status}`)).toEqual([
        "GET /api/invite/cire-wedding?from=get 200",
        "POST /api/invite/resolve?from=post 200",
      ]);
      expect(relayed.map((one) => one.workerUserAgent)).toEqual(["absent", "present"]);
      expect(existsSync(join(INVITES, ".wrangler"))).toBe(hadWrangler);
    },
    TEST_MS,
  );

  test(
    "PF35: a config whose main names a missing file ends the child with exit 3 and Wrangler's message, well before the readiness timeout",
    async () => {
      const api = origin(() => new Response("unused"));
      const { scratch, config } = fixture((parsed) => ({ ...parsed, main: "missing.js" }));
      const token = randomBytes(24).toString("hex");
      const relay = startRelay(
        api.origin,
        token,
        (url, init) => fetch(url, init),
        () => () => {},
      );
      stops.push(relay.stop);
      const started = Date.now();
      const reference = await child(scratch, config, { port: relay.port, token }, api.origin);
      const code = reference.gone() ? await reference.exited : "timeout";
      const message = reference
        .output()
        .split("\n")
        .filter((line) => line.startsWith("guest-route-parity-reference:"));
      artifact.pf35 = { code, message };
      expect(code).toBe(3);
      expect(Date.now() - started).toBeLessThan(START_MS);
      expect(message.join("\n")).toContain("missing.js");
      expect(api.seen).toEqual([]);
    },
    TEST_MS,
  );
});

describe("the reference on a port another program holds", () => {
  let held = 0;
  const tries: Child[] = [];
  let reference: Child & { readonly ready: boolean };
  let taken: number | null | undefined;

  beforeAll(async () => {
    const api = origin(() => new Response("unused"));
    const { scratch, config } = fixture((parsed) => parsed);
    const token = randomBytes(24).toString("hex");
    const relay = startRelay(
      api.origin,
      token,
      (url, init) => fetch(url, init),
      () => () => {},
    );
    stops.push(relay.stop);
    held = await heldPort();
    reference = await startOnFreePort((port) => {
      const one = spawnChild(
        tries.length === 0 ? held : port,
        scratch,
        config,
        { port: relay.port, token },
        api.origin,
      );
      tries.push(one);
      return settled(one);
    });
    taken = await tries[0]?.exited;
  }, 2 * START_MS);

  test("the child ends on Wrangler's address-in-use line, and is started again on another port, where it serves", () => {
    artifact.portTaken = { taken, starts: tries.length, ready: reference.ready };
    expect({ starts: tries.length, taken, ready: reference.ready }).toEqual({
      starts: 2,
      taken: 3,
      ready: true,
    });
    expect(reference.port).not.toBe(held);
  });
});
