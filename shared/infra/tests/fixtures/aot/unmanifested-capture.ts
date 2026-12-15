import { createApp } from "./app";

declare const __AOT_CAPTURE__: boolean;

const capturing = typeof __AOT_CAPTURE__ !== "undefined" && __AOT_CAPTURE__;
if (capturing) {
  globalThis.console.warn(
    '[elysia-aot] export `admin` (app "admin") gets no AOT manifest, its capture failed: fixture',
  );
}

export const app = capturing ? createApp("unmanifested") : undefined;
