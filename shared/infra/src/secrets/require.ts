import { Data, Redacted } from "effect";

import { tierOf, type Tier } from "../stage";
import { tierSecrets, type WorkerKey } from "./inventory";

export class MissingSecretsError extends Data.TaggedError("MissingSecretsError")<{
  readonly worker: WorkerKey;
  readonly tier: Tier;
  /** Required GitHub Environment secret names that are unset, empty or only whitespace. Never values. */
  readonly missing: readonly string[];
  /** Names whose value starts or ends with whitespace, an optional name holding only whitespace included. Never values. */
  readonly malformed: readonly string[];
  /** Names whose value breaks the rule its tier sets for it (`TIER_VALUE_RULES`). Never values. */
  readonly breaksRule: readonly string[];
  readonly message: string;
}> {}

interface ValueRule {
  readonly rule: string;
  readonly fits: (value: string) => boolean;
}

const AT_LEAST_32: ValueRule = {
  rule: "at least 32 characters",
  fits: (value) => value.length >= 32,
};

const BARE_HOST =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const isBareHost = (value: string): boolean => BARE_HOST.test(value.toLowerCase());

const isAddress = (value: string): boolean => {
  const at = value.lastIndexOf("@");
  return (
    /^[^\s@<>()[\]:;,"\\]+$/.test(value.slice(0, Math.max(at, 0))) &&
    isBareHost(value.slice(at + 1))
  );
};

const WIDGET_SECRET: ValueRule = {
  rule: "a Turnstile widget's own secret, not one of the test secrets Cloudflare publishes",
  fits: (value) => !/^[1-3]x0+AA$/.test(value),
};

const TIER_DISTINCT_PAIRS = {
  dev: [["OSN_ARC_KID_SECRET", "INTERNAL_SERVICE_SECRET"]],
  production: [],
} as const satisfies Record<Tier, readonly (readonly [string, string])[]>;

const TIER_VALUE_RULES = {
  dev: new Map<string, ValueRule>([
    [
      "STRIPE_SECRET_KEY",
      {
        rule: "a test-mode key, starting sk_test_ or rk_test_",
        fits: (value) => /^(sk|rk)_test_/.test(value),
      },
    ],
    [
      "BILLING_STRIPE_SECRET_KEY",
      {
        rule: "a test-mode key, starting sk_test_ or rk_test_",
        fits: (value) => /^(sk|rk)_test_/.test(value),
      },
    ],
    [
      "STRIPE_BILLING_WEBHOOK_SECRET",
      {
        rule: "a Stripe webhook signing secret, starting whsec_",
        fits: (value) => value.startsWith("whsec_"),
      },
    ],
    [
      "MUSUBI_AI_ANTHROPIC_KEY",
      {
        rule: "an Anthropic API key, starting sk-ant-, with no whitespace in it, and not an admin key, an OAuth token, a session key or a request token",
        fits: (value) => /^sk-ant-(?!admin|oat|ort|sid|req)\S+$/.test(value),
      },
    ],
    [
      "SUPPORT_ACCESS_TEAM",
      {
        rule: "the Access team's host alone, <team>.cloudflareaccess.com, with no scheme, port or path",
        fits: isBareHost,
      },
    ],
    [
      "SUPPORT_OPERATOR_EMAIL",
      { rule: "one email address alone, with no display name", fits: isAddress },
    ],
    ["SUPPORT_TURNSTILE_SECRET_KEY", WIDGET_SECRET],
    ["DEV_LOGIN_SECRET", AT_LEAST_32],
    ["CIRE_GUEST_LINK_SECRET", AT_LEAST_32],
    ["CIRE_INTERNAL_REVOKE_SECRET", AT_LEAST_32],
    ["CIRE_OWNER_NOTICE_MARK_SECRET", AT_LEAST_32],
    ["INTERNAL_SERVICE_SECRET", AT_LEAST_32],
    ["OSN_ARC_KID_SECRET", AT_LEAST_32],
  ]),
  production: new Map<string, ValueRule>([["SUPPORT_TURNSTILE_SECRET_KEY", WIDGET_SECRET]]),
} satisfies Record<Tier, ReadonlyMap<string, ValueRule>>;

/**
 * Reads every secret the inventory declares for `worker` at `stage` from
 * `env` (the GitHub Environment secrets a deploy job passes through), and
 * throws before anything is uploaded when a required one is unset, empty or
 * only whitespace, any value carries leading or trailing whitespace, or a
 * value breaks a rule its tier sets (`TIER_VALUE_RULES`). An optional
 * secret is left out only when it is unset or empty; one holding only
 * whitespace is refused, because leaving it out would delete the live
 * secret from the Worker. A value is never trimmed: a pasted trailing newline
 * would otherwise reach the Worker as a different key. The error names each
 * secret and the rule it breaks, never a value.
 *
 * On a tier whose secrets stay on the Worker (`source: "worker"`) it reads
 * nothing and returns none, whatever `env` holds: the stack uploads no
 * secret there, and the upload keeps every secret the Worker holds.
 */
export function requireSecrets(input: {
  readonly worker: WorkerKey;
  readonly stage: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}): Readonly<Record<string, Redacted.Redacted<string>>> {
  const tier = tierOf(input.stage);
  const row = tierSecrets(input.worker, tier);
  if (row.source === "worker") return {};
  const rules = TIER_VALUE_RULES[tier];
  const missing: string[] = [];
  const malformed: string[] = [];
  const breaksRule: string[] = [];
  const present: (readonly [string, Redacted.Redacted<string>])[] = [];
  const read = (name: string, required: boolean): void => {
    const value = input.env[name];
    if (value === undefined || value === "" || (required && value.trim() === "")) {
      if (required) missing.push(name);
    } else if (value !== value.trim()) {
      malformed.push(name);
    } else if (rules.get(name)?.fits(value) === false) {
      breaksRule.push(name);
    } else {
      present.push([name, Redacted.make(value)]);
    }
  };
  for (const name of row.secrets) read(name, true);
  for (const name of row.optional) read(name, false);
  const mustDiffer = new Map<string, string>();
  for (const [name, other] of TIER_DISTINCT_PAIRS[tier]) {
    const value = input.env[name];
    if (value !== undefined && value !== "" && value === input.env[other]) {
      if (present.some(([held]) => held === name) && present.some(([held]) => held === other)) {
        breaksRule.push(name);
        mustDiffer.set(name, `different from ${other}`);
      }
    }
  }
  if (missing.length > 0 || malformed.length > 0 || breaksRule.length > 0) {
    const broken = breaksRule.map(
      (name) => `${name} (must be ${mustDiffer.get(name) ?? rules.get(name)?.rule})`,
    );
    const parts = [
      missing.length > 0 ? `unset or blank: ${missing.join(", ")}` : "",
      malformed.length > 0 ? `leading or trailing whitespace: ${malformed.join(", ")}` : "",
      breaksRule.length > 0 ? `that break the ${tier} tier's rules: ${broken.join(", ")}` : "",
    ].filter((part) => part !== "");
    throw new MissingSecretsError({
      worker: input.worker,
      tier,
      missing,
      malformed,
      breaksRule,
      message: `${input.worker} cannot deploy at stage '${input.stage}' (${tier} tier). GitHub Environment secrets ${parts.join("; ")}.`,
    });
  }
  return Object.fromEntries(present);
}

export class SeedValueError extends Data.TaggedError("SeedValueError")<{
  /** The environment variable's name. Never its value. */
  readonly variable: string;
  readonly message: string;
}> {}

/**
 * One value a stack builds its own seed from, never uploaded to a Worker;
 * refused unset, blank or padded. The value is never trimmed, and the error
 * names the variable only.
 */
export function requireSeedValue(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string {
  const value = env[name] ?? "";
  if (value.trim() === "") {
    throw new SeedValueError({
      variable: name,
      message: `${name} is unset or blank; the stack needs it to build its seed.`,
    });
  }
  if (value !== value.trim()) {
    throw new SeedValueError({
      variable: name,
      message: `${name} has leading or trailing whitespace; the stack takes it as given, never trimmed.`,
    });
  }
  return value;
}
