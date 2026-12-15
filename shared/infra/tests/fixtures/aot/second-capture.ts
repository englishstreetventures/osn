import { createApp } from "./app";

declare const __AOT_CAPTURE__: boolean;

export const app =
  typeof __AOT_CAPTURE__ !== "undefined" && __AOT_CAPTURE__ ? createApp("second") : undefined;
