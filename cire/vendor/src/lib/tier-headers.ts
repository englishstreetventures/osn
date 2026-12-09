import { tierHeaders as sharedTierHeaders } from "@cire/build-tools/tier-headers";
import type { AstroIntegration } from "astro";

import { resolveApiUrl } from "./api-origin";

export default function tierHeaders(): AstroIntegration {
  return sharedTierHeaders({
    apiUrl: (env) => resolveApiUrl(env.PUBLIC_CIRE_API_URL, env.PUBLIC_API_URL),
    bundle: "client",
  });
}
