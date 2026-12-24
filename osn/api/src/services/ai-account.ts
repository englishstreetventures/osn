import type { AiExportAnswer } from "./account-export";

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
