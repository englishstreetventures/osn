import {
  GrowthBook,
  type FeatureDefinitions,
  type SavedGroupsValues,
} from "@growthbook/growthbook";
import { Temporal } from "@shared/temporal";

const REGISTRY = {
  "cire.account-linking": false,
} as const satisfies Record<string, boolean | string | number>;

/**
 * Widen a registry literal to the flag's runtime value type: a boolean flag's
 * default reads as the literal `false`, but at runtime the flag can take either
 * boolean, so its value type is `boolean` (likewise `string`/`number`).
 */
type Widen<T> = T extends boolean
  ? boolean
  : T extends number
    ? number
    : T extends string
      ? string
      : T;

/** {@link REGISTRY} with every default widened to the flag's value type. */
type FlagRegistry = { readonly [K in keyof typeof REGISTRY]: Widen<(typeof REGISTRY)[K]> };

/**
 * The flag registry: every flag the code may read, mapped to the value it takes
 * when GrowthBook is unconfigured, unreachable, or has no rule for it. This is
 * the contract between code and the GrowthBook dashboard — a key here must match
 * a feature key there, and the default here is the fail-safe value.
 *
 * Keep keys namespaced by product (`cire.*`, `osn.*`) so one dashboard can serve
 * every Worker without collisions. Values may be boolean, string, or number;
 * the default's type is the flag's type for {@link FlagEvaluator.getValue}.
 *
 * Widening happens once, here, on the way out of {@link REGISTRY} — so
 * `FlagValue` is a plain lookup into this type and `FLAGS[key]` type-checks
 * against it even for a generic key, with no cast anywhere below.
 */
export const FLAGS: FlagRegistry = REGISTRY;

/** A valid flag key — the keys of {@link FLAGS}. Typo ⇒ compile error. */
export type FlagKey = keyof typeof FLAGS;

/** The value type of a given flag — its registry default's type, widened. */
export type FlagValue<K extends FlagKey> = (typeof FLAGS)[K];

/**
 * Per-request targeting attributes handed to GrowthBook. `id` is the bucketing
 * key for percentage rollouts (a stable per-user/per-guest id ⇒ a user stays on
 * the same side of a 20% rollout across requests). Any extra fields become
 * targeting attributes (e.g. `weddingId`, `role`, `env`).
 */
export interface FlagAttributes {
  /** Stable bucketing id (osn profile id, guest session id, …). */
  id?: string;
  [attribute: string]: string | number | boolean | undefined;
}

/**
 * Evaluates flags for one request's attributes. Every method is synchronous and
 * never throws — an unknown/unconfigured flag falls back to its registry
 * default.
 */
export interface FlagEvaluator {
  /**
   * True when the flag is on. For a non-boolean flag, GrowthBook's truthiness
   * of the evaluated value; prefer {@link getValue} for string/number flags.
   */
  isOn(key: FlagKey): boolean;
  /**
   * The flag's evaluated value, typed to the registry default's type. Returns
   * the registry default when GrowthBook has no value for it.
   */
  getValue<K extends FlagKey>(key: K): FlagValue<K>;
}

/** Per-call options for {@link FeatureFlags.forRequest}. */
export interface ForRequestOptions {
  /**
   * The request's `waitUntil`. Given one, a cached payload up to two TTLs old
   * is served at once and its refresh runs in the background under this
   * `waitUntil`, so the request does not wait on the CDN. Without one, or with
   * an older payload, the refresh runs in line, as on a cold cache. Leave it
   * out where the flag guards a write and must read as current.
   */
  waitUntil?: ((promise: Promise<unknown>) => void) | undefined;
}

/**
 * Builds per-request {@link FlagEvaluator}s. Hold ONE of these per Worker (built
 * from env once) and call {@link forRequest} per request with that request's
 * attributes.
 */
export interface FeatureFlags {
  /**
   * Evaluate flags for a request. Loads the SDK payload (cached; may hit the
   * CDN on a cold/expired cache) then returns a synchronous evaluator bound to
   * `attributes`. Fail-safe: on any load failure the evaluator uses the last
   * good payload, or coded defaults if none. Pass `options.waitUntil` to serve
   * a stale payload at once and refresh it in the background.
   */
  forRequest(attributes?: FlagAttributes, options?: ForRequestOptions): Promise<FlagEvaluator>;
}

/** Minimal fetch shape — the global `fetch` satisfies it. */
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

const globalFetch: FetchLike = (input, init) => fetch(input, init);

/**
 * Minimal KV shape this module needs (a subset of Cloudflare's `KVNamespace`).
 * Optional everywhere — absent ⇒ the payload cache lives only in the isolate's
 * memory (still correct, just not shared across isolates).
 */
export interface FlagsKV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

/** The slice of `ExecutionContext` we use — lets a refresh outlive the response. */
export interface WaitUntilCtx {
  waitUntil(promise: Promise<unknown>): void;
}

export interface FeatureFlagsConfig {
  /**
   * GrowthBook SDK client key (`GROWTHBOOK_CLIENT_KEY`). Unset/empty ⇒ the
   * provider is inert: coded defaults only, zero network.
   */
  clientKey?: string | undefined | null;
  /** GrowthBook API/CDN host. Defaults to {@link DEFAULT_API_HOST}. */
  apiHost?: string | undefined | null;
  /** Optional KV namespace for a cross-isolate payload cache. */
  kv?: FlagsKV | undefined | null;
  /** Optional execution context so payload refreshes run after the response. */
  ctx?: WaitUntilCtx | undefined | null;
  /** Cache freshness window in seconds. Default {@link DEFAULT_TTL_SECONDS}. */
  ttlSeconds?: number;
  /** Test seam; defaults to the instrumented fetch. */
  fetchImpl?: FetchLike;
  /** Test seam for the cache clock, in epoch milliseconds; defaults to `Temporal.Now`. */
  now?: () => number;
}

/** GrowthBook's managed CDN. */
export const DEFAULT_API_HOST = "https://cdn.growthbook.io";
/** Default payload cache window: 60s. A flag change propagates within this. */
export const DEFAULT_TTL_SECONDS = 60;
const STALE_SERVE_TTLS = 2;
const KV_PAYLOAD_KEY = "gb:payload";

interface SdkPayload {
  features?: FeatureDefinitions;
  savedGroups?: SavedGroupsValues;
}

interface CachedPayload {
  payload: SdkPayload;
  fetchedAt: number;
}

/**
 * Build a {@link FeatureFlags} provider from config. Safe to call once per
 * Worker and reuse; the payload cache lives on the returned object (and,
 * optionally, in KV).
 */
export function createFeatureFlags(config: FeatureFlagsConfig): FeatureFlags {
  const clientKey = config.clientKey?.trim();

  if (!clientKey) {
    return {
      async forRequest() {
        return defaultsEvaluator();
      },
    };
  }

  const apiHost = (config.apiHost?.trim() || DEFAULT_API_HOST).replace(/\/+$/, "");
  const ttlMs = (config.ttlSeconds ?? DEFAULT_TTL_SECONDS) * 1000;
  const staleServeMs = ttlMs * STALE_SERVE_TTLS;
  const fetchImpl = config.fetchImpl ?? globalFetch;
  const kv = config.kv ?? null;
  const ctx = config.ctx ?? null;
  const clock = config.now ?? (() => Temporal.Now.instant().epochMilliseconds);
  const url = `${apiHost}/api/features/${clientKey}`;

  let memo: CachedPayload | null = null;
  let inFlight: Promise<CachedPayload | null> | null = null;

  function refresh(
    now: number,
    waitUntil: ForRequestOptions["waitUntil"],
  ): Promise<CachedPayload | null> {
    if (!inFlight) {
      inFlight = fetchPayload(url, fetchImpl, now)
        .then((fetched) => {
          if (fetched) {
            memo = fetched;
            if (kv) {
              const write = writeKv(kv, fetched, config.ttlSeconds ?? DEFAULT_TTL_SECONDS);
              if (ctx) ctx.waitUntil(write);
              else if (waitUntil) waitUntil(write);
              else void write.catch(() => {});
            }
          }
          return fetched;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  }

  async function loadPayload(
    now: number,
    waitUntil: ForRequestOptions["waitUntil"],
  ): Promise<SdkPayload> {
    if (memo && now - memo.fetchedAt < ttlMs) return memo.payload;

    if (!memo && kv) {
      const cached = await readKv(kv);
      if (cached) {
        memo = cached;
        if (now - cached.fetchedAt < ttlMs) return cached.payload;
      }
    }

    if (memo && waitUntil && now - memo.fetchedAt < staleServeMs) {
      waitUntil(refresh(now, waitUntil));
      return memo.payload;
    }

    const refreshed = await refresh(now, waitUntil);

    return refreshed?.payload ?? memo?.payload ?? {};
  }

  return {
    async forRequest(attributes, options) {
      let payload: SdkPayload;
      try {
        payload = await loadPayload(clock(), options?.waitUntil);
      } catch {
        payload = memo?.payload ?? {};
      }
      return gbEvaluator(payload, attributes);
    },
  };
}

async function readKv(kv: FlagsKV): Promise<CachedPayload | null> {
  try {
    const raw = await kv.get(KV_PAYLOAD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPayload;
    if (!parsed || typeof parsed.fetchedAt !== "number" || !parsed.payload) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeKv(kv: FlagsKV, cached: CachedPayload, ttlSeconds: number): Promise<void> {
  try {
    await kv.put(KV_PAYLOAD_KEY, JSON.stringify(cached), {
      expirationTtl: Math.max(60, ttlSeconds * 10),
    });
  } catch {}
}

async function fetchPayload(
  url: string,
  fetchImpl: FetchLike,
  now: number,
): Promise<CachedPayload | null> {
  try {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as SdkPayload;
    return {
      payload: { features: data.features ?? {}, savedGroups: data.savedGroups ?? {} },
      fetchedAt: now,
    };
  } catch {
    return null;
  }
}

function gbEvaluator(payload: SdkPayload, attributes: FlagAttributes | undefined): FlagEvaluator {
  const gb = new GrowthBook({ attributes: attributes ?? {} });
  gb.initSync({ payload });

  return {
    isOn(key) {
      try {
        return gb.isOn(key);
      } catch {
        return Boolean(FLAGS[key]);
      }
    },
    getValue(key) {
      try {
        return gb.getFeatureValue(key, FLAGS[key]) as FlagValue<typeof key>;
      } catch {
        return FLAGS[key];
      }
    },
  };
}

function defaultsEvaluator(): FlagEvaluator {
  return {
    isOn(key) {
      return Boolean(FLAGS[key]);
    },
    getValue(key) {
      return FLAGS[key];
    },
  };
}

/**
 * Build a provider with explicit flag values — no GrowthBook, no network. For
 * tests, and for callers that want to force flags from code. A flag absent from
 * `overrides` falls back to its {@link FLAGS} registry default.
 *
 * ```ts
 * const flags = createStaticFlags({ "cire.account-linking": true });
 * ```
 */
export function createStaticFlags(
  overrides: Partial<{ [K in FlagKey]: FlagValue<K> }> = {},
): FeatureFlags {
  const pick = <K extends FlagKey>(key: K): FlagValue<K> => overrides[key] ?? FLAGS[key];
  const evaluator: FlagEvaluator = {
    isOn(key) {
      return Boolean(pick(key));
    },
    getValue(key) {
      return pick(key);
    },
  };
  return {
    async forRequest() {
      return evaluator;
    },
  };
}
