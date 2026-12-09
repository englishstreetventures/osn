import { readdir, readFile, writeFile } from "node:fs/promises";

import type { AstroIntegration } from "astro";

/** The cire-api origin every app's `public/_headers` is written for. */
export const PRODUCTION_API_ORIGIN = "https://api.cireweddings.com";

const productionOrigin = () => /https:\/\/api\.cireweddings\.com(?![\w.:-])/g;

const productionSocketOrigin = () => /wss:\/\/api\.cireweddings\.com(?![\w.:-])/g;

const PLAIN_HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;

const isLoopback = (hostname: string) =>
  hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1";

function originOf(apiUrl: string): string {
  let url: URL;
  try {
    url = new URL(apiUrl);
  } catch {
    throw new Error(`tier-headers: cannot read the cire-api URL ${JSON.stringify(apiUrl)}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`tier-headers: the cire-api URL ${JSON.stringify(apiUrl)} is not http(s)`);
  }
  if (!PLAIN_HOSTNAME.test(url.hostname)) {
    throw new Error(
      `tier-headers: the cire-api URL ${JSON.stringify(apiUrl)} has a host that is not a plain DNS name`,
    );
  }
  if (url.protocol === "http:" && !isLoopback(url.hostname)) {
    throw new Error(
      `tier-headers: the cire-api URL ${JSON.stringify(apiUrl)} is http but not loopback; a deployed API must be https`,
    );
  }
  return url.origin;
}

function deployableOrigin(apiUrl: string, origin: string): string {
  const tier = process.env.OSN_DEPLOY_TIER;
  if (tier === undefined) return origin;
  const named = `OSN_DEPLOY_TIER is ${JSON.stringify(tier)}`;
  if (isLoopback(new URL(origin).hostname)) {
    throw new Error(
      `tier-headers: ${named}, so this build deploys, but the cire-api URL ${JSON.stringify(apiUrl)} is on this machine; set the build step's cire-api URL`,
    );
  }
  if (tier !== "dev" && tier !== "production") {
    throw new Error(`tier-headers: ${named}, which is neither "dev" nor "production"`);
  }
  if (tier === "production" && origin !== PRODUCTION_API_ORIGIN) {
    throw new Error(
      `tier-headers: ${named}, but the cire-api URL ${JSON.stringify(apiUrl)} is not ${PRODUCTION_API_ORIGIN}`,
    );
  }
  return origin;
}

/**
 * `contents` with every production cire-api origin replaced by `apiUrl`'s, and
 * every production socket origin by its `ws:`/`wss:` twin, since an `https:`
 * source does not admit a `wss:` URL. Throws when the file names no production
 * origin, since there would be nothing to point at the tier's API and the
 * policy would ship unchanged.
 */
export function retargetHeaders(contents: string, apiUrl: string): string {
  const origin = originOf(apiUrl);
  if (!productionOrigin().test(contents)) {
    throw new Error(`tier-headers: _headers does not name ${PRODUCTION_API_ORIGIN}`);
  }
  const socketOrigin = origin.replace(/^http/, "ws");
  return contents
    .replace(productionSocketOrigin(), () => socketOrigin)
    .replace(productionOrigin(), () => origin);
}

/** Whether any `.js` or `.mjs` file under `dir` contains `origin`. */
export async function bundleNamesOrigin(dir: URL, origin: string): Promise<boolean> {
  const scripts = (await readdir(dir, { recursive: true })).filter(
    (entry) => entry.endsWith(".js") || entry.endsWith(".mjs"),
  );
  const sources = await Promise.all(scripts.map((entry) => readFile(new URL(entry, dir), "utf8")));
  return sources.some((source) => source.includes(origin));
}

/** The string values of Vite's resolved env, by name. */
export type BuildEnv = Readonly<Record<string, string | undefined>>;

export interface TierHeadersOptions {
  /**
   * The cire-api URL this build calls: the same chain the app's own code
   * resolves from `import.meta.env`, applied to Vite's resolved env.
   */
  apiUrl: (env: BuildEnv) => string;
  /**
   * The build output that carries the API URL, and so must name the origin the
   * header now names. `client` is the directory Astro reports when the build
   * is done, which also holds `_headers`: a static site whose client scripts
   * call the API. `server` is Astro's `build.server` directory: a
   * server-rendered site whose pages read the URL on the server and hand it to
   * islands as a prop, so no client script carries it.
   */
  bundle: "client" | "server";
}

export function tierHeaders({
  apiUrl: resolveApiUrl,
  bundle,
}: TierHeadersOptions): AstroIntegration {
  let apiUrl: string | undefined;
  let serverDir: URL | undefined;

  return {
    name: "cire-tier-headers",
    hooks: {
      "astro:config:setup": ({ command, updateConfig }) => {
        if (command !== "build") return;
        updateConfig({
          vite: {
            plugins: [
              {
                name: "cire-tier-headers:env",
                configResolved(config) {
                  const env = Object.entries(config.env).filter(
                    (entry): entry is [string, string] => typeof entry[1] === "string",
                  );
                  apiUrl = resolveApiUrl(Object.fromEntries(env));
                },
              },
            ],
          },
        });
      },

      "astro:config:done": ({ config }) => {
        serverDir = config.build.server;
      },

      "astro:build:done": async ({ dir, logger }) => {
        if (apiUrl === undefined) {
          throw new Error("tier-headers: never received Vite's env, so cannot set the CSP origin");
        }
        const origin = deployableOrigin(apiUrl, originOf(apiUrl));
        const bundleDir = bundle === "client" ? dir : serverDir;
        if (bundleDir === undefined) {
          throw new Error(
            "tier-headers: never received Astro's config, so cannot find the server bundle",
          );
        }
        const file = new URL("_headers", dir);
        const headers = retargetHeaders(await readFile(file, "utf8"), apiUrl);
        if (!(await bundleNamesOrigin(bundleDir, origin))) {
          throw new Error(
            `tier-headers: no ${bundle} script names ${origin}, so the CSP would not match the API this build calls`,
          );
        }
        await writeFile(file, headers);
        logger.info(`CSP in _headers points at ${origin}`);
      },
    },
  };
}
