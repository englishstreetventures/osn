import type { Module } from "../lib/dashboard-route";

/** The portal's page and the module shell's panel, shared by the views and by
 *  `PortalOutline`, so the outline stands where the view lands. */
export const PAGE_MAIN =
  "page-frame @container/page flex flex-col gap-8 pt-3.5 pb-6 @2xl/frame:py-10 low:py-5 short:py-3";

/** The second column of `beside-rail`. */
export const SHELL_PANEL = "@container/panel relative col-start-2 min-w-0 flex-1";

const SPLIT_AT_FOLD: ReadonlySet<Module> = new Set([
  "overview",
  "events",
  "checklist",
  "budget",
  "vendors",
]);

const SUB_SPLIT_AT_FOLD: ReadonlySet<string> = new Set([
  "guests/rsvps",
  "registry/list",
  "settings/wedding",
  "settings/hosts",
  "settings/export",
]);

/**
 * Does this page put its columns either side of the window's middle?
 * Its `beside-rail` then carries `data-splits-at-fold`, which hands the page
 * `--rail-beside`. A page that takes `bench` joins one of the two lists, by
 * module or by tab; every other page leaves it out, so a press of the sidebar's
 * toggle does not restyle it.
 */
export const splitsAtFold = (module: Module, sub: string): boolean =>
  SPLIT_AT_FOLD.has(module) || SUB_SPLIT_AT_FOLD.has(`${module}/${sub}`);
