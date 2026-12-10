const STUB_ID = "\0cire-invites:solid-server-components";

const SERVER_COMPONENT_ENTRIES = new Set(["@solidjs/web/frames", "@solidjs/web/server-functions"]);

/**
 * A Vite plugin that keeps Solid's server-component runtime out of the Worker
 * bundle. `@astrojs/solid-js-renderer` imports `@solidjs/web/frames` and
 * `@solidjs/web/server-functions` only when `solidJs({ serverFunctions: {
 * components: true } })` is set, which this site does not set; the bundler
 * cannot see that, so without this plugin both, and the serializers they load,
 * ship in `dist/server` and never run. Here the renderer's import of either
 * resolves to a module that throws, which the renderer catches and treats as
 * no server components. Any other importer gets the real module.
 * `scripts/guard-no-server-components-in-server.sh` fails the build when the
 * stub is missing from `dist/server` or either real module is in it. Remove the
 * plugin and that guard together before turning server components on.
 */
export function stubSolidServerComponents() {
  return {
    name: "cire-invites:stub-solid-server-components",
    enforce: "pre" as const,
    resolveId(source: string, importer: string | undefined): string | null {
      if (!SERVER_COMPONENT_ENTRIES.has(source)) return null;
      if (!importer?.includes("@astrojs/solid-js-renderer")) return null;
      return STUB_ID;
    },
    load(id: string): string | null {
      if (id !== STUB_ID) return null;
      return 'throw new Error("cire/invites builds without Solid server components");\n';
    },
  };
}
