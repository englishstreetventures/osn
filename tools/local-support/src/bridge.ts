import type { CireSupportCalls, MusubiSupportCalls } from "@musubi/support/contract";

import { type Entrypoint, type LocalSupport, TOKEN_HEADER } from "./runner";

const SHARED_METHODS = {
  open: true,
  openSignedOut: true,
  list: true,
  read: true,
  writeAgain: true,
  close: true,
  unread: true,
  status: true,
} as const satisfies Record<keyof CireSupportCalls & keyof MusubiSupportCalls, true>;

const CIRE_METHODS = {
  ...SHARED_METHODS,
  raiseLimit: true,
  limit: true,
  forgetPeople: true,
  forgetSubjects: true,
} as const satisfies Record<keyof CireSupportCalls, true>;

const MUSUBI_METHODS = {
  ...SHARED_METHODS,
  exportRows: true,
  forget: true,
  tidy: true,
  health: true,
} as const satisfies Record<keyof MusubiSupportCalls, true>;

const LOOPBACK_HOST =
  /^(?:localhost|127\.0\.0\.1|\[::1\]|(?:[a-z0-9-]+\.)+localhost)(?::\d{1,5})?$/i;
const LOOPBACK_ADDRESS = /^(?:::1|(?:::ffff:)?127(?:\.\d{1,3}){3})$/i;

const each = (value: string | null): readonly string[] =>
  value === null ? [] : value.split(",").map((one) => one.trim());

const fromThisMachine = (headers: Headers): boolean =>
  LOOPBACK_HOST.test(headers.get("host") ?? "") &&
  each(headers.get("x-forwarded-for")).every((one) => LOOPBACK_ADDRESS.test(one)) &&
  each(headers.get("x-forwarded-host")).every((one) => LOOPBACK_HOST.test(one));

const refuse = (status: number, reason: string) => new Response(reason, { status });

const NOT_ARGUMENTS = "a call's arguments are a JSON array";

const BODILESS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

const NOT_PASSED: ReadonlySet<string> = new Set([
  "connection",
  "content-length",
  "host",
  "transfer-encoding",
  TOKEN_HEADER.toLowerCase(),
]);

interface Class {
  readonly methods: object;
  readonly entrypoint: Pick<Entrypoint<object>, "attempt">;
}

const callOn = async (
  { methods, entrypoint }: Class,
  request: Request,
  [method = "", ...rest]: readonly string[],
): Promise<Response> => {
  if (request.method !== "POST" || rest.length > 0 || !Object.hasOwn(methods, method)) {
    return refuse(404, "not found");
  }
  const type = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return refuse(415, NOT_ARGUMENTS);
  const args: unknown = await request.json().catch(() => null);
  if (!Array.isArray(args)) return refuse(400, NOT_ARGUMENTS);
  const outcome = await entrypoint.attempt(method, ...args);
  return "threw" in outcome
    ? refuse(500, "the Musubi support Worker failed the call")
    : Response.json(outcome.answer);
};

const openInbox = async (
  support: Pick<LocalSupport, "access" | "inbox">,
  request: Request,
  { pathname, search }: URL,
): Promise<Response> =>
  support.inbox(
    `${pathname}${search}`,
    {
      method: request.method,
      headers: Object.fromEntries(
        [...request.headers].filter(([name]) => !NOT_PASSED.has(name.toLowerCase())),
      ),
      body: BODILESS.has(request.method) ? null : await request.bytes(),
    },
    await support.access.token(),
  );

/** What the bridge asks of a Worker. */
export type Bridged = Pick<LocalSupport, "access" | "inbox"> & {
  readonly cire: Pick<Entrypoint<object>, "attempt">;
  readonly musubi: Pick<Entrypoint<object>, "attempt">;
};

/** The HTTP way in to a local Musubi support Worker. */
export interface Bridge {
  /** Its origin: `POST <url>/cire/<method>`, `POST <url>/musubi/<method>`, and the inbox on every other path. */
  readonly url: string;
  readonly port: number;
  stop(): Promise<void>;
}

/**
 * Serves `support` on `127.0.0.1:<port>` to the Bun dev servers, which have no
 * service bindings, and to a browser. `POST /cire/<method>` calls
 * `CireSupport` and `POST /musubi/<method>` calls `MusubiSupport`, with the
 * arguments as a JSON array. Each class answers its own methods alone, as each
 * deployed binding does, so a caller of one cannot reach the other by a
 * method's name. Every other path is the inbox's, and gets a valid Access
 * token for the owner in place of any the request had.
 *
 * Refuses a request whose `Host` is not a loopback name or `*.localhost`, and
 * one a proxy passed on for another machine. A call to a class is refused with
 * an `Origin` too, which every browser `POST` has; the inbox gets its `Origin`
 * and judges it. A call the Worker throws on is a 500 without its words.
 *
 * A request that comes before `support` has started waits for it.
 */
export function startBridge(support: Bridged | Promise<Bridged>, port: number): Bridge {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    idleTimeout: 60,
    async fetch(request) {
      if (!fromThisMachine(request.headers)) return refuse(403, "forbidden");
      const url = new URL(request.url);
      const [, name = "", ...rest] = url.pathname.split("/");
      if (name !== "cire" && name !== "musubi") return openInbox(await support, request, url);
      if (request.headers.has("origin")) return refuse(403, "forbidden");
      const { cire, musubi } = await support;
      return callOn(
        name === "cire"
          ? { methods: CIRE_METHODS, entrypoint: cire }
          : { methods: MUSUBI_METHODS, entrypoint: musubi },
        request,
        rest,
      );
    },
  });
  const listening = server.port ?? port;
  return {
    url: `http://127.0.0.1:${listening}`,
    port: listening,
    stop: () => server.stop(true),
  };
}
