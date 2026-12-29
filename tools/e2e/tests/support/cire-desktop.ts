/**
 * The desktop window of the flows that measure how cire's portals and invite
 * look. The host portal's bars grow a step at 90rem of page width, 1440 px. A
 * 1440 px window meets it on a Mac, whose scrollbar takes no width, and misses
 * it on CI's Linux, whose scrollbar takes 15 px. At 1425 px both are under it.
 */
export const CIRE_DESKTOP = { width: 1425, height: 900 } as const;
