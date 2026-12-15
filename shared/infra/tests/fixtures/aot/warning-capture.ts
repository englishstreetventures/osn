import { createApp } from "./app";

declare const __AOT_CAPTURE__: boolean;

interface Overlap {
  readonly events?: string[];
  readonly started?: () => void;
  readonly otherBuildActive?: Promise<void>;
}

const capturing = typeof __AOT_CAPTURE__ !== "undefined" && __AOT_CAPTURE__;
if (capturing) {
  const overlap: Overlap = globalThis as never;
  overlap.events?.push("warning capture started");
  overlap.started?.();
  await overlap.otherBuildActive;
  overlap.events?.push("warning logged");
  globalThis.console.warn(
    "[elysia-aot] fixture: unfrozen slots compile at runtime and will fail on workerd.",
  );
}

export const app = capturing ? createApp("warning") : undefined;
