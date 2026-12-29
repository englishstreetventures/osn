interface Modules {
  getModuleInfo: (id: string) => { importers: readonly string[] } | null;
}

const PORTAL = "/components/OrganiserApp.tsx";
const SIGN_IN = "/sign-in-panel.tsx";

function islandsOver(id: string, modules: Modules) {
  const found = new Set([id]);
  for (const at of found) {
    for (const importer of modules.getModuleInfo(at)?.importers ?? []) found.add(importer);
  }
  const files = [...found].map((one) => one.split("?")[0]!);
  const isUnder = (island: string) => files.some((file) => file.endsWith(island));
  return { portal: isUnder(PORTAL), signIn: isUnder(SIGN_IN) };
}

/**
 * The two files that hold what the portal always loads: `both`, for what the
 * sign-in page loads too, and `portal`, for the rest. The bundler puts what a
 * module imports in its file with it, so `both` is filled first: were it not, the
 * sign-in page would load all of the portal.
 */
export const portalChunks = [
  {
    name: (id: string, modules: Modules): string | null => {
      const { portal, signIn } = islandsOver(id, modules);
      return portal && signIn ? "both" : null;
    },
    priority: 2,
  },
  {
    name: (id: string, modules: Modules): string | null => {
      const { portal, signIn } = islandsOver(id, modules);
      return portal && !signIn ? "portal" : null;
    },
    priority: 1,
  },
];
