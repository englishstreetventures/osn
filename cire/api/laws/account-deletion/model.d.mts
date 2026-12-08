export type List<T> = { $: "Nil" } | { $: "Con"; head: T; tail: List<T> };
export type Maybe<T> = { $: "None" } | { $: "Some"; value: T };
export type AppAct = { $: "AppAct"; id: number; offers: List<number>; fallback: Maybe<number> };

export type Role = { $: "Owner" } | { $: "Editor" } | { $: "Viewer" } | { $: "Helper" };
export type Seat = { $: "Seat"; profile: number; account: number; role: Role };
export type W = { $: "W"; live: boolean; seats: List<Seat> };
export type WEv =
  | { $: "Add"; profile: number; account: number; role: Role }
  | { $: "Remove"; profile: number }
  | { $: "SetRole"; profile: number; role: Role }
  | { $: "EraseAcct"; account: number }
  | { $: "Discard" }
  | { $: "Revive"; profile: number };

declare const model: {
  readonly "weddings:created": (profile: number, account: number) => W;
  readonly "weddings:step": (w: W, e: WEv) => W;
  readonly "weddings:preview": (account: number, wedding: number, w: W) => List<AppAct>;
};
export default model;
