import { Schema } from "effect";

/** What `AiAccount` answers each call osn-api makes, untyped at run time like every RPC answer. */
export type AiAccountAnswer =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string };

/** The wallets and the profiles one `forget` names: at most 200 of each. */
export interface AiForgetInput {
  readonly wallets: readonly string[];
  readonly profiles: readonly string[];
}

/** Where a page of an export ended: what the next page starts after. */
export interface AiExportCursor {
  readonly at: number;
  readonly row: number;
}

/** One page of what the Worker holds of an account: its wallet's rows, or none for null, and those of 1 to 100 profiles. */
export interface AiExportInput {
  readonly wallet: string | null;
  readonly profiles: readonly string[];
  readonly after: AiExportCursor | null;
}

const AiPage = Schema.Struct({
  ok: Schema.Literal(true),
  funds: Schema.Array(
    Schema.Struct({
      kind: Schema.String,
      group: Schema.NullOr(Schema.String),
      amount: Schema.Int,
      startsAt: Schema.NullOr(Schema.Int),
      endsAt: Schema.NullOr(Schema.Int),
      createdAt: Schema.Int,
    }),
  ),
  changes: Schema.Array(
    Schema.Struct({ source: Schema.String, amount: Schema.Int, createdAt: Schema.Int }),
  ),
  permissions: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      product: Schema.String,
      loan: Schema.Boolean,
      profile: Schema.NullOr(Schema.String),
      group: Schema.NullOr(Schema.String),
      monthlyLimit: Schema.Int,
      used: Schema.Int,
      endedAt: Schema.NullOr(Schema.Int),
    }),
  ),
  freeUse: Schema.Array(
    Schema.Struct({ product: Schema.String, profile: Schema.String, spent: Schema.Int }),
  ),
  calls: Schema.Array(
    Schema.Union([
      Schema.Struct({
        ranBy: Schema.Literal("you"),
        feature: Schema.String,
        model: Schema.NullOr(Schema.String),
        paidBy: Schema.String,
        group: Schema.NullOr(Schema.String),
        charged: Schema.NullOr(Schema.Int),
        inputTokens: Schema.NullOr(Schema.Int),
        outputTokens: Schema.NullOr(Schema.Int),
        outcome: Schema.String,
        at: Schema.Int,
      }),
      Schema.Struct({
        ranBy: Schema.Literals(["someone_else", "no_longer_known"]),
        paidBy: Schema.String,
        charged: Schema.Int,
        day: Schema.Int,
      }),
    ]),
  ),
  next: Schema.NullOr(Schema.Struct({ at: Schema.Int, row: Schema.Int })),
});

/** One page of what the Worker holds of an account. */
export type AiExportPage = typeof AiPage.Type;

/** What the Worker answers for one page, decoded before any of it is written: a field this names is written, and no other. */
export const AiExportAnswer = Schema.Union([AiPage, Schema.Struct({ ok: Schema.Literal(false) })]);

export type AiExportAnswer = typeof AiExportAnswer.Type;

/** An approval for `product` to spend `wallet` for `profile`, up to `monthlyLimit` millionths of a US dollar a month. */
export interface AiApproveInput {
  readonly wallet: string;
  readonly product: "cire";
  readonly profile: string;
  readonly monthlyLimit: number;
}

/** What `approve` answers: the permission's id. */
export type AiPermissionAnswer =
  | { readonly ok: true; readonly permission: string }
  | { readonly ok: false; readonly error: string };

/** The Musubi AI Worker's `AiAccount`, as osn-api calls it over the binding. */
export interface AiAccountBinding {
  openWallet(input: { readonly wallet: string }): Promise<AiAccountAnswer>;
  approve(input: AiApproveInput): Promise<AiPermissionAnswer>;
  forget(input: AiForgetInput): Promise<AiAccountAnswer>;
  exportRows(input: AiExportInput): Promise<AiExportAnswer>;
  tidy(): Promise<AiAccountAnswer>;
  health(): Promise<AiAccountAnswer>;
}
