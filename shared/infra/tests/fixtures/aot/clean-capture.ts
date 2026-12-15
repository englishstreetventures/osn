import { createApp } from "./app";

declare const __AOT_CAPTURE__: boolean;

const capturing = typeof __AOT_CAPTURE__ !== "undefined" && __AOT_CAPTURE__;
if (capturing) {
  const overlap: { readonly events?: string[] } = globalThis as never;
  overlap.events?.push("clean capture ran");
}

export const app = capturing ? createApp("clean") : undefined;
