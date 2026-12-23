/** The portal's page and the module shell's columns, shared by the views and by
 *  `PortalOutline`, so the outline stands where the view lands. */
export const PAGE_MAIN = "page-frame @container/page flex flex-col gap-8 py-8 @2xl/frame:py-10";

export const SHELL_COLUMNS =
  "flex flex-col gap-5 pb-(--foot-h) @2xl/shell:flex-row @2xl/shell:gap-8 @2xl/shell:pb-0 @5xl/shell:gap-10";

export const SHELL_PANEL = "@container/panel relative min-w-0 flex-1";

export const MODULE_HEADING = "font-display text-text text-ui-lg leading-ui-none font-light";
