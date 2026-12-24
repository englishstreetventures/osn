import type { AiAccountCalls, CireAiCalls } from "@musubi/ai/contract";

import type { Entrypoint, LocalAi } from "./runner";

const CIRE_METHODS = {
  run: true,
  whoPays: true,
  setIncluded: true,
  endLoans: true,
  forgetGroup: true,
} as const satisfies Record<keyof CireAiCalls, true>;

const ACCOUNT_METHODS = {
  openWallet: true,
  approve: true,
  lend: true,
  changeLimit: true,
  endPermission: true,
  usage: true,
  exportRows: true,
  forget: true,
  tidy: true,
  health: true,
} as const satisfies Record<keyof AiAccountCalls, true>;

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

/** The HTTP way in to a local Musubi AI Worker. */
export interface Bridge {
  /** Its origin: `POST <url>/cire/<method>` and `POST <url>/account/<method>`. */
  readonly url: string;
  stop(): Promise<void>;
}

/**
 * Serves `ai` on `127.0.0.1:<port>` to the Bun dev servers, which have no
 * service bindings: `POST /cire/<method>` calls `CireAi` and
 * `POST /account/<method>` calls `AiAccount`, with the arguments as a JSON
 * array. Each class answers its own methods alone, as each deployed binding
 * does, so a caller of one cannot reach the other by a method's name.
 *
 * Refuses a request whose `Host` is not a loopback name or `*.localhost`, one a
 * proxy passed on for another machine, and one that carries `Origin`, which
 * every browser `POST` does. A call the Worker throws on is a 500 without its
 * words.
 */
export function startBridge(ai: LocalAi, port: number): Bridge {
  const classes: ReadonlyMap<
    string,
    { readonly methods: object; readonly entrypoint: Pick<Entrypoint<object>, "attempt"> }
  > = new Map([
    ["cire", { methods: CIRE_METHODS, entrypoint: ai.cire }],
    ["account", { methods: ACCOUNT_METHODS, entrypoint: ai.account }],
  ]);

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    idleTimeout: 60,
    async fetch(request) {
      if (!fromThisMachine(request.headers) || request.headers.has("origin")) {
        return refuse(403, "forbidden");
      }
      const [, name = "", method = "", ...rest] = new URL(request.url).pathname.split("/");
      const called = classes.get(name);
      if (
        request.method !== "POST" ||
        called === undefined ||
        rest.length > 0 ||
        !Object.hasOwn(called.methods, method)
      ) {
        return refuse(404, "not found");
      }
      const type = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
      if (type !== "application/json") return refuse(415, NOT_ARGUMENTS);
      const args: unknown = await request.json().catch(() => null);
      if (!Array.isArray(args)) return refuse(400, NOT_ARGUMENTS);
      const outcome = await called.entrypoint.attempt(method, ...args);
      return "threw" in outcome
        ? refuse(500, "the Musubi AI Worker failed the call")
        : Response.json(outcome.answer);
    },
  });

  return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}
