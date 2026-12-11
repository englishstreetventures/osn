import { createApp } from "./app";

declare const __AOT_CAPTURE__: boolean;

const capturing = typeof __AOT_CAPTURE__ !== "undefined" && __AOT_CAPTURE__;
if (capturing) {
  const signal: { readonly started?: () => void } = globalThis as never;
  signal.started?.();
  await new Promise((done) => setTimeout(done, 500));
  globalThis.console.warn(
    "[elysia-aot] fixture: unfrozen slots compile at runtime and will fail on workerd.",
  );
}

export const app = capturing ? createApp("warning") : undefined;
