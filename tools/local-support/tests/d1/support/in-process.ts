import { mock } from "bun:test";

import type { CireSupportCalls, MusubiSupportCalls } from "@musubi/support/contract";

import { ACCESS_KEYS_URL } from "../../../src/access";
import type { EmailMessage } from "../../../src/email";
import { DEFAULTS, type InboxInit, type LocalSupport, TOKEN_HEADER } from "../../../src/runner";
import { type CapturedSpan, capturingSpans } from "./capture-spans";
import { type Owner, ownerAt } from "./inbox";
import "./metrics";
import { type MeasuredStatement, measuredD1 } from "./measured-d1";

interface Context {
  readonly waitUntil: (promise: Promise<unknown>) => void;
  readonly passThroughOnException: () => void;
  readonly tracing: object;
}

type ClassOf<Calls> = new (ctx: Context, env: object) => Calls;

interface Entry {
  readonly CireSupport: ClassOf<CireSupportCalls>;
  readonly MusubiSupport: ClassOf<MusubiSupportCalls>;
  readonly default: {
    fetch(request: Request, env: object, ctx: Context): Response | Promise<Response>;
  };
}

const ENTRY = new URL("../../../../../musubi/support/src/entry.ts", import.meta.url).href;

let loaded: Promise<Entry> | undefined;

const entry = (): Promise<Entry> => {
  loaded ??= (async () => {
    await mock.module("cloudflare:workers", () => ({
      WorkerEntrypoint: class {
        constructor(
          readonly ctx: unknown,
          readonly env: unknown,
        ) {}
      },
    }));
    return (await import(ENTRY)) as Entry;
  })();
  return loaded;
};

const outside = globalThis.fetch;

const LOOPBACK: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);

const heldTo = (support: LocalSupport): typeof fetch =>
  Object.assign(
    async (...args: Parameters<typeof fetch>): Promise<Response> => {
      const [target] = args;
      const url = target instanceof Request ? target.url : String(target);
      if (url === ACCESS_KEYS_URL) return support.access.keys();
      if (LOOPBACK.has(new URL(url).hostname)) return outside(...args);
      throw new Error("the entry fetched an address that is not the Access team's keys");
    },
    { preconnect: outside.preconnect },
  );

/** One invocation of the Worker, measured until the last thing it left to `waitUntil` was done. */
export interface Measured<Answer> {
  readonly answer: Answer;
  /** How many promises the invocation had given to `waitUntil` when it returned to its caller, before any was awaited. */
  readonly waitingAtOnce: number;
  readonly statements: readonly MeasuredStatement[];
  readonly spans: readonly CapturedSpan[];
}

type AnswerOf<Method> = Method extends (...args: infer _Arguments) => Promise<infer Answer>
  ? Answer
  : never;
type ArgumentsOf<Method> = Method extends (...args: infer Arguments) => infer _Answer
  ? Arguments
  : never;

/** The Worker's entry in this process, on a running Worker's database and stand-ins. */
export interface InProcess {
  cire<Name extends keyof CireSupportCalls>(
    method: Name,
    ...args: ArgumentsOf<CireSupportCalls[Name]>
  ): Promise<Measured<AnswerOf<CireSupportCalls[Name]>>>;
  musubi<Name extends keyof MusubiSupportCalls>(
    method: Name,
    ...args: ArgumentsOf<MusubiSupportCalls[Name]>
  ): Promise<Measured<AnswerOf<MusubiSupportCalls[Name]>>>;
  /** Runs `commit` once, when the next write is about to be sent: behind what the invocation has read, and before what it writes. */
  beforeNextWrite(commit: () => Promise<void>): void;
  /** Runs `change` once, when the next write has been committed: before anything the invocation does next. */
  afterNextWrite(change: () => Promise<void>): void;
  /** Sends one request to the inbox as it is given, with a token when there is one, and adds no length to it. */
  inbox(path: string, init?: InboxInit, token?: string): Promise<Response>;
  /** The owner at a browser, every request answered by the entry's own `fetch`. */
  readonly owner: Owner;
  /** Each request the owner made, measured, in order. */
  readonly requests: readonly Measured<Response>[];
}

/**
 * Runs the product's entry in this process, through its two classes and its
 * `fetch`, so a test can read what Miniflare hides, the statements an
 * invocation sends and its spans, and can commit something between two of
 * them. Its emails go to `support`'s stand-in, and its only fetch is for the
 * Access team's keys.
 */
export async function inProcess(support: LocalSupport): Promise<InProcess> {
  const { CireSupport, MusubiSupport, default: handler } = await entry();
  const requests: Measured<Response>[] = [];
  let commit: (() => Promise<void>) | undefined;
  let change: (() => Promise<void>) | undefined;
  const beforeWrite = async () => {
    const once = commit;
    commit = undefined;
    await once?.();
  };
  const afterWrite = async () => {
    const once = change;
    change = undefined;
    await once?.();
  };

  const invoke = async <Answer>(
    run: (env: object, ctx: Context) => Answer | Promise<Answer>,
  ): Promise<Measured<Answer>> => {
    const pending: Promise<unknown>[] = [];
    const { tracing, spans } = capturingSpans();
    const { db, sent } = measuredD1(support.db, beforeWrite, afterWrite);
    const env = {
      ...DEFAULTS,
      DB: db,
      EMAIL: {
        send: async (message: EmailMessage) => {
          const refusal = await support.email.deliver(message);
          if (refusal !== null) {
            throw Object.assign(new Error(refusal.message), { code: refusal.code });
          }
          return { messageId: "local-support" };
        },
      },
    };
    globalThis.fetch = heldTo(support);
    try {
      const answered = run(env, {
        waitUntil: (promise) => void pending.push(promise),
        passThroughOnException: () => undefined,
        tracing,
      });
      const waitingAtOnce = pending.length;
      const answer = await answered;
      for (const promise of pending) await promise;
      return { answer, waitingAtOnce, statements: sent, spans };
    } finally {
      globalThis.fetch = outside;
    }
  };

  const call =
    <Calls extends object>(made: ClassOf<Calls>) =>
    <Name extends keyof Calls>(method: Name, ...args: readonly unknown[]) =>
      invoke((env, ctx) => {
        const entrypoint = new made(ctx, env) as Record<
          Name,
          (...given: readonly unknown[]) => Promise<never>
        >;
        return entrypoint[method](...args);
      });

  const inbox: InProcess["inbox"] = async (
    path,
    { method = "GET", headers = {}, body = null } = {},
    token,
  ) => {
    const request = new Request(new URL(path, DEFAULTS.SUPPORT_INBOX_ORIGIN), {
      method,
      headers: token === undefined ? headers : { ...headers, [TOKEN_HEADER]: token },
      body: body === null ? null : new Uint8Array(Buffer.from(body)),
    });
    const measured = await invoke((env, ctx) => handler.fetch(request, env, ctx));
    requests.push(measured);
    return measured.answer;
  };

  return {
    cire: call(CireSupport),
    musubi: call(MusubiSupport),
    beforeNextWrite: (given) => {
      commit = given;
    },
    afterNextWrite: (given) => {
      change = given;
    },
    requests,
    inbox,
    owner: ownerAt(inbox, () => support.access.token()),
  };
}
