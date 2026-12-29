import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";

import type { AiAccountCalls, CireAiCalls } from "@musubi/ai/contract";
import type { Env } from "@musubi/ai/env";
import { Miniflare, Request as MiniflareRequest, Response as MiniflareResponse } from "miniflare";

import { applyMigrations } from "../../local-billing/src/migrations";
import { aiBundle, aiCompatibility, REPO_ROOT } from "./bundle";
import { createStandIn, type StandIn, type StandInOptions } from "./outbound";

/** The key the stand-in accepts. It opens nothing. */
export const TEST_KEY = "local-ai-not-a-real-key";

/** A variable of the Worker a test may set; `null` leaves it unset. */
export type AiVariables = {
  readonly [Name in Exclude<keyof Env, "DB" | "RL_AI_PROFILE_20_60">]?: string | null;
};

/** The variables a Worker starts with. */
export const DEFAULTS = {
  OSN_ENV: "local",
  AI_ENABLED: "true",
  AI_DAILY_CAP: "5000000",
  AI_FREE_DAILY_CAP: "1000000",
  AI_FREE_OWNER_CAP: "200000",
  MUSUBI_AI_ANTHROPIC_KEY: TEST_KEY,
} as const satisfies AiVariables;

const SDK_ENVIRONMENT = {
  ANTHROPIC_BASE_URL: "https://not-anthropic.invalid",
  ANTHROPIC_CUSTOM_HEADERS: "x-local-ai-environment: set",
  ANTHROPIC_LOG: "debug",
};

const MIGRATIONS = join(REPO_ROOT, "musubi/ai/migrations");

/** The header that carries the boot's secret to the Worker in front of the two classes. */
export const SECRET_HEADER = "x-local-ai-secret";

const CALLER = `
const trusted = (request, env) => {
  const [given, held] = [request.headers.get("${SECRET_HEADER}") ?? "", env.SECRET].map((text) =>
    new TextEncoder().encode(text),
  );
  return given.byteLength === held.byteLength && crypto.subtle.timingSafeEqual(given, held);
};
const outcomeOf = async (env, { binding, method, args }) => {
  try {
    return { answer: await env[binding][method](...args) };
  } catch (error) {
    return { threw: error instanceof Error ? error.message : String(error) };
  }
};
const leaving = async (env, id) => {
  await env.LEAVE.fetch("http://leave/" + id);
  return { threw: "the caller went away" };
};
export default {
  async fetch(request, env) {
    if (!trusted(request, env)) return new Response("forbidden", { status: 403 });
    const call = await request.json();
    const outcome = outcomeOf(env, call);
    return Response.json(
      await (call.leaveId === undefined
        ? outcome
        : Promise.race([outcome, leaving(env, call.leaveId)])),
    );
  },
};
`;

/** What a call came to: the Worker's answer, or the message of what it threw. */
export type Outcome<Answer> = { readonly answer: Answer } | { readonly threw: string };

type ArgumentsOf<Method> = Method extends (...args: infer Arguments) => infer _Answer
  ? Arguments
  : never;

type AnswerOf<Method> = Method extends (...args: infer _Arguments) => Promise<infer Answer>
  ? Answer
  : never;

/** One of the Worker's entrypoints, reached through the caller Worker's binding to it. */
export interface Entrypoint<Calls> {
  /** Calls `method`, and rejects when the call threw. */
  call<Name extends keyof Calls & string>(
    method: Name,
    ...args: ArgumentsOf<Calls[Name]>
  ): Promise<AnswerOf<Calls[Name]>>;
  /** Calls any name with any arguments, and says whether it threw. */
  attempt(method: string, ...args: readonly unknown[]): Promise<Outcome<unknown>>;
  /** Starts `method` for a caller that can finish before the answer, which then rejects. */
  start<Name extends keyof Calls & string>(
    method: Name,
    ...args: ArgumentsOf<Calls[Name]>
  ): { readonly answer: Promise<AnswerOf<Calls[Name]>>; leave(): void };
}

/** A Miniflare D1 database, as a test reads and back-dates it. */
export type D1Handle = Awaited<ReturnType<Miniflare["getD1Database"]>>;

/** How a Worker is run, beside its variables. */
export interface RunOptions extends StandInOptions {
  /** Where its database is kept, and left when it stops. Unset, a new folder that `stop` removes. */
  readonly stateDir?: string;
  /** Takes what the Worker writes to its output. Unset, {@link LocalAi.logs} keeps it. */
  readonly onOutput?: (text: string) => void;
}

/** A running Musubi AI Worker. */
export interface LocalAi {
  readonly cire: Entrypoint<CireAiCalls>;
  readonly account: Entrypoint<AiAccountCalls>;
  readonly provider: StandIn;
  /** The migration files this start applied. */
  readonly applied: readonly string[];
  /** Where Miniflare listens, which answers 403 to anyone but this. A restart moves it. */
  readonly origin: string;
  /** The status the Worker's own `fetch`, its default export, answers a request for `path`. */
  fetchStatus(path: string): Promise<number>;
  /** The Worker's database. A restart replaces the handle, so read it from here each time. */
  readonly db: D1Handle;
  /** Everything the Worker has written to its output, restarts included, unless {@link RunOptions.onOutput} took it. */
  logs(): string;
  /** Kills the Worker where it stands and starts it again on the same database, with `variables` over its own. */
  restart(variables?: AiVariables): Promise<void>;
  /** Stops the Worker and removes its database, unless it was given a folder to keep it in. A call still running then never settles. */
  stop(): Promise<void>;
}

const toMiniflare = async (answer: Response): Promise<MiniflareResponse> =>
  new MiniflareResponse(answer.body as ConstructorParameters<typeof MiniflareResponse>[0], {
    status: answer.status,
    headers: [...answer.headers],
  });

const BODILESS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

const toRequest = async (request: MiniflareRequest): Promise<Request> =>
  new Request(request.url, {
    method: request.method,
    headers: [...request.headers],
    body: BODILESS.has(request.method) ? null : await request.arrayBuffer(),
  });

const bindingsOf = (variables: AiVariables) => ({
  ...SDK_ENVIRONMENT,
  ...Object.fromEntries(
    Object.entries({ ...DEFAULTS, ...variables }).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  ),
});

/**
 * Starts the Musubi AI Worker, the bundle the musubi stack deploys, in workerd
 * through Miniflare: a caller Worker with one binding to each entrypoint, the
 * Worker on a D1 database, and its outbound fetch held to a stand-in for
 * Anthropic. The Worker's environment also holds what the Anthropic SDK reads
 * when its client is not told otherwise, so a client that leaves out `baseURL`
 * calls an address the stand-in refuses, and one that leaves out `logLevel`
 * prints what it sends. The SDK adds the custom header whatever its client is
 * told. Any program on this machine can reach the port Miniflare listens on, so
 * the caller Worker answers 403 to a request without the secret drawn at each
 * start. The database is new, and `stop` removes it, and so does a start that
 * fails; with a `stateDir` it is kept there, and a start applies only the
 * migrations it has not had.
 */
export async function startLocalAi(
  variables: AiVariables = {},
  { stateDir, onOutput, answersProbes = false }: RunOptions = {},
): Promise<LocalAi> {
  const { modules } = await aiBundle();
  const compatibility = aiCompatibility();
  const provider = createStandIn(TEST_KEY, { answersProbes });
  const state = stateDir ?? mkdtempSync(join(tmpdir(), "local-ai-"));
  mkdirSync(state, { recursive: true });
  const departures = new Map<string, Promise<void>>();
  const secret = randomBytes(32).toString("hex");
  let current: AiVariables = variables;
  let output = "";
  const written =
    onOutput ??
    ((text: string) => {
      output += text;
    });

  const boot = async (): Promise<{ miniflare: Miniflare; origin: string; db: D1Handle }> => {
    const miniflare = new Miniflare({
      cf: false,
      d1Persist: join(state, "d1"),
      handleRuntimeStdio: (stdout: Readable, stderr: Readable) => {
        for (const stream of [stdout, stderr]) {
          stream.setEncoding("utf8").on("data", written);
        }
      },
      workers: [
        {
          name: "caller",
          modules: true,
          script: CALLER,
          compatibilityDate: compatibility.date,
          bindings: { SECRET: secret },
          serviceBindings: {
            CIRE: { name: "ai", entrypoint: "CireAi" },
            ACCOUNT: { name: "ai", entrypoint: "AiAccount" },
            LEAVE: async (request: MiniflareRequest) => {
              await departures.get(new URL(request.url).pathname.slice(1));
              return new MiniflareResponse(null);
            },
          },
        },
        {
          name: "ai",
          modulesRoot: "/",
          modules: modules.map(({ path, contents }) => ({
            type: "ESModule" as const,
            path: `/${path}`,
            contents,
          })),
          compatibilityDate: compatibility.date,
          compatibilityFlags: compatibility.flags,
          d1Databases: { DB: "musubi-ai-db-local" },
          ratelimits: {
            RL_AI_PROFILE_20_60: { namespace_id: "2108", simple: { limit: 20, period: 60 } },
          },
          bindings: bindingsOf(current),
          outboundService: async (request: MiniflareRequest) =>
            toMiniflare(await provider.handle(await toRequest(request))),
        },
      ],
    });
    try {
      const { origin } = await miniflare.ready;
      return { miniflare, origin, db: await miniflare.getD1Database("DB", "ai") };
    } catch (error) {
      await miniflare.dispose();
      throw error;
    }
  };

  let running: Awaited<ReturnType<typeof boot>> | undefined;
  let stopped = false;
  const stop = async () => {
    stopped = true;
    try {
      await running?.miniflare.dispose();
    } finally {
      running = undefined;
      if (stateDir === undefined) rmSync(state, { recursive: true, force: true });
    }
  };
  const live = () => {
    if (running === undefined) throw new Error("the local AI Worker is stopped");
    return running;
  };

  const entrypoint = <Calls>(binding: string): Entrypoint<Calls> => {
    const send = async (
      method: string,
      args: readonly unknown[],
      leaveId?: string,
    ): Promise<Outcome<unknown>> => {
      try {
        const response = await live().miniflare.dispatchFetch("http://localhost/", {
          method: "POST",
          headers: { [SECRET_HEADER]: secret },
          body: JSON.stringify({ binding, method, args, leaveId }),
        });
        return (await response.json()) as Outcome<unknown>;
      } catch (error) {
        if (stopped) return new Promise<never>(() => {});
        throw error;
      }
    };
    const answered = async <Answer>(sent: Promise<Outcome<unknown>>, method: string) => {
      const outcome = await sent;
      if ("threw" in outcome) throw new Error(`${binding}.${method} threw: ${outcome.threw}`);
      return outcome.answer as Answer;
    };
    return {
      call: (method, ...args) => answered(send(method, args), method),
      attempt: (method, ...args) => send(method, args),
      start: (method, ...args) => {
        const leaveId = String(departures.size);
        const departure = Promise.withResolvers<void>();
        departures.set(leaveId, departure.promise);
        return {
          answer: answered(send(method, args, leaveId), method),
          leave: departure.resolve,
        };
      },
    };
  };

  let applied: readonly string[];
  try {
    running = await boot();
    applied = await applyMigrations(running.db, MIGRATIONS);
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    cire: entrypoint<CireAiCalls>("CIRE"),
    account: entrypoint<AiAccountCalls>("ACCOUNT"),
    provider,
    applied,
    async fetchStatus(path) {
      const worker = await live().miniflare.getWorker("ai");
      return (await worker.fetch(new URL(path, "http://localhost").href)).status;
    },
    get origin() {
      return live().origin;
    },
    get db() {
      return live().db;
    },
    logs: () => output,
    async restart(over = {}) {
      await live().miniflare.dispose();
      running = undefined;
      current = { ...current, ...over };
      running = await boot();
    },
    stop,
  };
}
