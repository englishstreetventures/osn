import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  apiBundleOptions,
  WORKER_BUNDLE_EXTERNAL,
  type BundleSource,
  type BundleSourceProps,
} from "@shared/infra";

const INFRA = resolve(import.meta.dirname, "../..");
const WRANGLER = resolve(INFRA, "../api/wrangler.toml");

interface WranglerToml {
  readonly main: string;
  readonly compatibility_date: string;
  readonly compatibility_flags: readonly string[];
  readonly env: Readonly<
    Record<string, { readonly vars?: Readonly<Record<string, string>> } | undefined>
  >;
}

const UNDECLARED_VARS: Readonly<Record<string, string>> = {
  PULSE_CORS_ORIGIN: "https://pulse.capture.invalid",
  OSN_OIDC_CLIENT_ID: "pulse-capture",
};

const SECRETS = ["OSN_OIDC_CLIENT_SECRET", "INTERNAL_SERVICE_SECRET"] as const;

/**
 * pulse-api, for `shared/infra/scripts/bundle-worker.ts`. No stack deploys it,
 * so its props come from `pulse/api/wrangler.toml` and the same
 * {@link apiBundleOptions} every stack's API Worker builds with.
 */
export const bundleSource: BundleSource = {
  dir: INFRA,
  props: async (stage): Promise<BundleSourceProps> => {
    const wrangler = Bun.TOML.parse(readFileSync(WRANGLER, "utf8")) as WranglerToml;
    const vars = { ...wrangler.env[stage]?.vars, ...UNDECLARED_VARS };
    const bindings: Record<string, string> = {
      DB: "Cloudflare.D1Database",
      ...Object.fromEntries(Object.keys(vars).map((name) => [name, "var"])),
      ...Object.fromEntries(SECRETS.map((name) => [name, "secret"])),
    };
    return {
      main: resolve(INFRA, "../api", wrangler.main),
      bindings,
      build: apiBundleOptions(
        { entry: resolve(INFRA, "../api/src/aot-capture.ts") },
        { stage, vars, secrets: [...SECRETS], bindings: ["DB"] },
        WORKER_BUNDLE_EXTERNAL,
      ),
      compatibility: {
        date: wrangler.compatibility_date,
        flags: [...wrangler.compatibility_flags],
      },
    };
  },
};
