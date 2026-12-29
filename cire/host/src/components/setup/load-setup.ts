/** Reads setup's own chunk, which the portal's first load leaves out. */
export const loadSetup = () => import("./Setup");

/** Starts that read as the pointer or focus reaches a button that opens setup. */
export const warmSetup = (): void => void loadSetup().catch(() => {});
