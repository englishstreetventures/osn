import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";

import type { CireSupportCalls, MusubiSupportCalls } from "@musubi/support/contract";
import type { Env } from "@musubi/support/env";
import { DEV_APPS, devUrls } from "@shared/dev-urls";
import { Miniflare, Request as MiniflareRequest, Response as MiniflareResponse } from "miniflare";

import { applyMigrations } from "../../local-billing/src/migrations";
import {
  ACCESS_AUDIENCE,
  ACCESS_KEYS_URL,
  ACCESS_TEAM,
  type AccessStandIn,
  createAccessStandIn,
  OPERATOR,
} from "./access";
import { REPO_ROOT, supportBundle, supportCompatibility } from "./bundle";
import { createEmailStandIn, type EmailMessage, type EmailStandIn } from "./email";

/** A variable of the Worker a test may set; `null` leaves it unset. */
export type SupportVariables = {
  readonly [Name in Exclude<keyof Env, "DB" | "EMAIL">]?: string | null;
};

const senderOn = (app: "@cire/landing" | "@musubi/social") =>
  `support@${DEV_APPS[app].name}.localhost`;

const local = devUrls("@tools/local-support", {});

/** The pages an email links to, on the apps `urls` names. */
export const helpPagesOn = (urls: ReturnType<typeof devUrls>) => ({
  SUPPORT_HOST_HELP_URL: `${urls["@cire/host"]}/#/help`,
  SUPPORT_VENDOR_HELP_URL: `${urls["@cire/vendor"]}/#/help`,
  SUPPORT_ACCOUNT_HELP_URL: `${urls["@musubi/social"]}/`,
});

/** The variables a Worker starts with. */
export const DEFAULTS = {
  OSN_ENV: "local",
  SUPPORT_ENABLED: "true",
  SUPPORT_INBOX_ORIGIN: local["@tools/local-support"],
  SUPPORT_FROM_CIRE: senderOn("@cire/landing"),
  SUPPORT_FROM_MUSUBI: senderOn("@musubi/social"),
  ...helpPagesOn(local),
  SUPPORT_ACCESS_TEAM: ACCESS_TEAM,
  SUPPORT_ACCESS_AUD: ACCESS_AUDIENCE,
  SUPPORT_OPERATOR_EMAIL: OPERATOR,
} as const satisfies SupportVariables;

const MIGRATIONS = join(REPO_ROOT, "musubi/support/migrations");

/** The header Cloudflare Access puts its token in. */
export const TOKEN_HEADER = "Cf-Access-Jwt-Assertion";

/** The header that carries the boot's secret to the Worker in front of the two classes. */
export const SECRET_HEADER = "x-local-support-secret";

const CALLER = `
import { Buffer } from "node:buffer";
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
const inboxAnswer = async (env, { url, method, headers, body }) => {
  const response = await env.INBOX.fetch(
    new Request(url, {
      method,
      headers,
      body: body === null ? null : Buffer.from(body, "base64"),
      redirect: "manual",
    }),
  );
  return {
    status: response.status,
    headers: [...response.headers],
    body: Buffer.from(await response.arrayBuffer()).toString("base64"),
  };
};
export default {
  async fetch(request, env) {
    if (!trusted(request, env)) return new Response("forbidden", { status: 403 });
    const { inbox, call } = await request.json();
    return Response.json(await (inbox ? inboxAnswer(env, inbox) : outcomeOf(env, call)));
  },
};
`;

const EMAIL_BINDING = `
export default function (env) {
  return {
    async send(message) {
      const response = await env.STAND_IN.fetch("http://email/", {
        method: "POST",
        body: JSON.stringify(message),
      });
      const refusal = await response.json();
      if (refusal !== null) throw Object.assign(new Error(refusal.message), { code: refusal.code });
      return { messageId: "local-support" };
    },
  };
}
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
}

/** A Miniflare D1 database, as a test reads and back-dates it. */
export type D1Handle = Awaited<ReturnType<Miniflare["getD1Database"]>>;

/** How a Worker is run, beside its variables. */
export interface RunOptions {
  /** Where its database is kept, and left when it stops. Unset, a new folder that `stop` removes. */
  readonly stateDir?: string;
  /** Takes what the Worker writes to its output. Unset, {@link LocalSupport.logs} keeps it. */
  readonly onOutput?: (text: string) => void;
}

/** A request to the inbox. */
export interface InboxInit {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array | null;
}

interface CallAsked {
  readonly binding: string;
  readonly method: string;
  readonly args: readonly unknown[];
}

interface InboxAsked {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | null;
}

interface InboxAnswer {
  readonly status: number;
  readonly headers: [string, string][];
  readonly body: string;
}

/** A running Musubi support Worker. */
export interface LocalSupport {
  readonly cire: Entrypoint<CireSupportCalls>;
  readonly musubi: Entrypoint<MusubiSupportCalls>;
  /**
   * Sends one request to the inbox, at its own origin, and follows no
   * redirect. It carries an Access token only when it is given one.
   */
  inbox(path: string, init?: InboxInit, token?: string): Promise<Response>;
  readonly access: AccessStandIn;
  readonly email: EmailStandIn;
  /** Every address the Worker fetched that is not the Access team's keys. Each was answered 403. */
  readonly strayFetches: readonly string[];
  /** The migration files this start applied. */
  readonly applied: readonly string[];
  /** Where Miniflare listens, which answers 403 to anyone but this. A restart moves it. */
  readonly origin: string;
  /** The Worker's database. A restart replaces the handle, so read it from here each time. */
  readonly db: D1Handle;
  /** Everything the Worker has written to its output, restarts included, unless {@link RunOptions.onOutput} took it. */
  logs(): string;
  /** Kills the Worker where it stands and starts it again on the same database, with `variables` over its own. */
  restart(variables?: SupportVariables): Promise<void>;
  /** Stops the Worker and removes its database, unless it was given a folder to keep it in. A call still running then never settles. */
  stop(): Promise<void>;
}

const bindingsOf = (variables: SupportVariables) =>
  Object.fromEntries(
    Object.entries({ ...DEFAULTS, ...variables }).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );

// WARNING: never resolve the path against the origin; `//name/` would name another host, and `//` is no URL.
const urlAt = (origin: string, path: string): string => {
  const url = new URL(origin);
  const query = path.indexOf("?");
  url.pathname = query === -1 ? path : path.slice(0, query);
  url.search = query === -1 ? "" : path.slice(query);
  return url.href;
};

const toMiniflare = async (answer: Response) =>
  new MiniflareResponse(await answer.text(), {
    status: answer.status,
    headers: [...answer.headers],
  });

/**
 * Starts the Musubi support Worker, the bundle the musubi stack deploys, in
 * workerd through Miniflare: a caller Worker with one binding to each
 * entrypoint, and the Worker on a D1 database, with stand-ins for Cloudflare
 * Access and the email binding. The Worker checks Access's token as it does
 * when deployed, against keys the stand-in publishes, and its outbound fetch
 * reaches nothing else. Any program on this machine can reach the port
 * Miniflare listens on, so the caller Worker answers 403 to a request without
 * the secret drawn at each start. Miniflare hands a request to any Worker its
 * `MF-Route-Override` names, so the support Worker's name is drawn then too.
 * The database is new, and `stop` removes it, and so does a start that fails;
 * with a `stateDir` it is kept there, and a start applies only the migrations
 * it has not had.
 */
export async function startLocalSupport(
  variables: SupportVariables = {},
  { stateDir, onOutput }: RunOptions = {},
): Promise<LocalSupport> {
  const { modules } = await supportBundle();
  const compatibility = supportCompatibility();
  const access = await createAccessStandIn();
  const email = createEmailStandIn([DEFAULTS.SUPPORT_FROM_CIRE, DEFAULTS.SUPPORT_FROM_MUSUBI]);
  const strayFetches: string[] = [];
  const state = stateDir ?? mkdtempSync(join(tmpdir(), "local-support-"));
  mkdirSync(state, { recursive: true });
  const secret = randomBytes(32).toString("hex");
  const worker = `support-${randomBytes(16).toString("hex")}`;
  let current: SupportVariables = variables;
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
          compatibilityFlags: ["nodejs_compat"],
          bindings: { SECRET: secret },
          serviceBindings: {
            CIRE: { name: worker, entrypoint: "CireSupport" },
            MUSUBI: { name: worker, entrypoint: "MusubiSupport" },
            INBOX: worker,
          },
        },
        {
          name: worker,
          modulesRoot: "/",
          modules: modules.map(({ path, contents }) => ({
            type: "ESModule" as const,
            path: `/${path}`,
            contents,
          })),
          compatibilityDate: compatibility.date,
          compatibilityFlags: compatibility.flags,
          d1Databases: { DB: "musubi-support-db-local" },
          wrappedBindings: { EMAIL: { scriptName: "email" } },
          bindings: bindingsOf(current),
          outboundService: async (request: MiniflareRequest) => {
            if (request.url === ACCESS_KEYS_URL) return toMiniflare(access.keys());
            strayFetches.push(request.url);
            return new MiniflareResponse(null, { status: 403 });
          },
        },
        {
          name: "email",
          modules: true,
          script: EMAIL_BINDING,
          serviceBindings: {
            STAND_IN: async (request: MiniflareRequest) =>
              MiniflareResponse.json(await email.deliver((await request.json()) as EmailMessage)),
          },
        },
      ],
    });
    try {
      const { origin } = await miniflare.ready;
      return { miniflare, origin, db: await miniflare.getD1Database("DB", worker) };
    } catch (error) {
      await miniflare.dispose();
      throw error;
    }
  };

  let running: Awaited<ReturnType<typeof boot>> | undefined;
  let stopped = false;
  const stop = async () => {
    stopped = true;
    email.release();
    try {
      await running?.miniflare.dispose();
    } finally {
      running = undefined;
      if (stateDir === undefined) rmSync(state, { recursive: true, force: true });
    }
  };
  const live = () => {
    if (running === undefined) throw new Error("the local support Worker is stopped");
    return running;
  };

  const ask = async <Answer>(
    asked: { call: CallAsked } | { inbox: InboxAsked },
  ): Promise<Answer> => {
    try {
      const response = await live().miniflare.dispatchFetch("http://localhost/", {
        method: "POST",
        headers: { [SECRET_HEADER]: secret },
        body: JSON.stringify(asked),
      });
      return (await response.json()) as Answer;
    } catch (error) {
      if (stopped) return new Promise<never>(() => {});
      throw error;
    }
  };

  const entrypoint = <Calls>(binding: string): Entrypoint<Calls> => {
    const attempt = (method: string, ...args: readonly unknown[]) =>
      ask<Outcome<unknown>>({ call: { binding, method, args } });
    return {
      async call(method, ...args) {
        const outcome = await attempt(method, ...args);
        if ("threw" in outcome) throw new Error(`${binding}.${method} threw: ${outcome.threw}`);
        return outcome.answer as never;
      },
      attempt,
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
    cire: entrypoint<CireSupportCalls>("CIRE"),
    musubi: entrypoint<MusubiSupportCalls>("MUSUBI"),
    async inbox(path, { method = "GET", headers = {}, body = null } = {}, token) {
      const at = { ...DEFAULTS, ...current }.SUPPORT_INBOX_ORIGIN ?? DEFAULTS.SUPPORT_INBOX_ORIGIN;
      const answer = await ask<InboxAnswer>({
        inbox: {
          url: urlAt(at, path),
          method,
          headers: token === undefined ? headers : { ...headers, [TOKEN_HEADER]: token },
          body: body === null ? null : Buffer.from(body).toString("base64"),
        },
      });
      return new Response(answer.body === "" ? null : Buffer.from(answer.body, "base64"), answer);
    },
    access,
    email,
    strayFetches,
    applied,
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
