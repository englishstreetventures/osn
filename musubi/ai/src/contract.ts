import type { Usage } from "./price";

/** Every product that may bring calls here. */
export const PRODUCTS = ["cire"] as const;

/** A product that may bring calls here. */
export type Product = (typeof PRODUCTS)[number];

/** The product `CireAi` answers for. */
export const CIRE: Product = "cire";

/** Why a call was refused, or ended with no answer. */
export type AiError =
  | "no_payer"
  | "limit_reached"
  | "too_large"
  | "rate_limited"
  | "ai_off"
  | "duplicate"
  | "declined"
  | "unavailable"
  | "bad_request";

/** Every refusal, from every method. */
export interface Refused {
  readonly ok: false;
  readonly error: AiError;
}

/** What a method with nothing to report answers. */
export type Done = { readonly ok: true } | Refused;

/** Whose AI a call spends: the group's own, the person's, or a loan to the group. */
export type PaidBy = "included" | "own" | "shared";

/** One call of a feature. `asked` is false for a suggestion nobody requested. */
export interface RunInput {
  readonly callId: string;
  readonly profile: string;
  readonly group: string;
  readonly feature: string;
  readonly input: unknown;
  readonly asked: boolean;
}

/** The feature's decoded output and who paid for it. */
export type RunAnswer =
  | { readonly ok: true; readonly output: unknown; readonly paidBy: PaidBy }
  | Refused;

export interface WhoPaysInput {
  readonly profile: string;
  readonly group: string;
  readonly feature: string;
  readonly asked: boolean;
}

/** Who would pay for the feature's largest input. A smaller call may be paid by another source. */
export type WhoPaysAnswer = { readonly ok: true; readonly paidBy: PaidBy } | Refused;

/**
 * `amount` is the group's total, in millionths of a US dollar, not an addition
 * to it. `asOf` is when the caller read the state it sends, in epoch
 * milliseconds, taken after its own change committed and before the read. One
 * older than the group's fund holds changes nothing and answers `{ ok: true }`;
 * one over a minute ahead of the Worker's clock is refused. Cire always sends
 * it. Left out, the change applies, whatever was read last.
 */
export interface SetIncludedInput {
  readonly group: string;
  readonly amount: number;
  readonly owner: string;
  readonly free: boolean;
  readonly asOf?: number;
}

/** With a profile, that lender's loans to the group; without one, all of them. */
export interface EndLoansInput {
  readonly group: string;
  readonly profile?: string;
}

export interface ForgetGroupInput {
  readonly group: string;
}

/** What `CireAi` answers cire-api. */
export interface CireAiCalls {
  run(input: RunInput): Promise<RunAnswer>;
  whoPays(input: WhoPaysInput): Promise<WhoPaysAnswer>;
  setIncluded(input: SetIncludedInput): Promise<Done>;
  endLoans(input: EndLoansInput): Promise<Done>;
  forgetGroup(input: ForgetGroupInput): Promise<Done>;
}

export interface WalletInput {
  readonly wallet: string;
}

export interface ApproveInput {
  readonly wallet: string;
  readonly product: Product;
  readonly profile: string;
  readonly monthlyLimit: number;
}

export interface LendInput extends ApproveInput {
  readonly group: string;
}

/**
 * The permission `approve` or `lend` started: what `changeLimit` and
 * `endPermission` take. Either method, sent again for a permission that is
 * live, sets its limit; sent after that one ended, it starts a new one.
 */
export type PermissionAnswer = { readonly ok: true; readonly permission: string } | Refused;

/** A new limit for a permission that is live. It never starts one. */
export interface ChangeLimitInput {
  readonly wallet: string;
  readonly permission: string;
  readonly monthlyLimit: number;
}

export interface EndPermissionInput {
  readonly wallet: string;
  readonly permission: string;
}

/** A plan period or the wallet's credits. `left` is its amount less what its calls spent and hold. */
export interface FundUsage {
  readonly id: string;
  readonly kind: "plan" | "credits";
  readonly left: number;
  readonly startsAt: number | null;
  readonly endsAt: number | null;
}

/** An approval or a loan. `used` is what it paid and holds this UTC month. */
export interface PermissionUsage {
  readonly id: string;
  readonly product: Product;
  readonly loan: boolean;
  readonly profile: string | null;
  readonly group: string | null;
  readonly monthlyLimit: number;
  readonly used: number;
  readonly endedAt: number | null;
}

/** A call the wallet paid for: who ran it, when, and what it cost. */
export interface CallUsage {
  readonly permission: string | null;
  readonly profile: string | null;
  readonly charged: number;
  readonly at: number;
}

/** `calls` holds the last 100, newest first. */
export type UsageAnswer =
  | {
      readonly ok: true;
      readonly funds: readonly FundUsage[];
      readonly permissions: readonly PermissionUsage[];
      readonly calls: readonly CallUsage[];
    }
  | Refused;

export interface ForgetProfileInput {
  readonly profile: string;
}

/** `on` is the flag, with every limit well formed and a key; `keyed` is the key alone. */
export type HealthAnswer =
  | { readonly ok: true; readonly on: boolean; readonly keyed: boolean }
  | Refused;

/** What `AiAccount` answers osn-api. */
export interface AiAccountCalls {
  openWallet(input: WalletInput): Promise<Done>;
  approve(input: ApproveInput): Promise<PermissionAnswer>;
  lend(input: LendInput): Promise<PermissionAnswer>;
  changeLimit(input: ChangeLimitInput): Promise<Done>;
  endPermission(input: EndPermissionInput): Promise<Done>;
  usage(input: WalletInput): Promise<UsageAnswer>;
  forgetWallet(input: WalletInput): Promise<Done>;
  forgetProfile(input: ForgetProfileInput): Promise<Done>;
  tidy(): Promise<Done>;
  health(): Promise<HealthAnswer>;
}

/** `source` names the purchase, so a notice of it sent twice adds once. */
export interface AddFundsInput {
  readonly wallet: string;
  readonly kind: "plan" | "credits";
  readonly amount: number;
  readonly source: string;
  readonly startsAt: number | null;
  readonly endsAt: number | null;
}

/** The fund the change is in: what `removeFunds` takes. */
export type FundsAnswer = { readonly ok: true; readonly fund: string } | Refused;

export interface RemoveFundsInput {
  readonly fund: string;
  readonly amount: number;
  readonly source: string;
}

/**
 * The end of one hold. `charged` is what the payer pays and `counted` what the
 * day's and the free limits keep; they differ only when the cost is unknown,
 * where they are 0 and the amount held, and `usage` is null.
 */
export interface SettleInput {
  readonly product: Product;
  readonly callId: string;
  readonly attempt: string;
  readonly outcome: "ok" | "declined" | "unavailable";
  readonly charged: number;
  readonly counted: number;
  readonly usage: Usage | null;
}

/** A span the Worker opens. */
export type SpanName =
  | "musubi_ai.hold"
  | "musubi_ai.provider"
  | "musubi_ai.settle"
  | `musubi_ai.${keyof CireAiCalls | keyof AiAccountCalls}`;

/** An attribute a span may carry, spelt as it is here. None holds an id. */
export type SpanAttribute = "product" | "feature" | "model" | "outcome";

/** What a span's `outcome` may say: a hold left `open`, a call that came out `ok`, or why it did not. */
export type SpanOutcome = "open" | "ok" | AiError;

/** What every method answers when it cannot do its work. */
export const UNAVAILABLE = { ok: false, error: "unavailable" } as const satisfies Refused;
