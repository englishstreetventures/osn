import { resolveApiUrl } from "./api-origin";

export const OSN_ACCOUNT_URL = import.meta.env.PUBLIC_OSN_ACCOUNT_URL ?? "http://localhost:1422";

export const CIRE_API_URL = resolveApiUrl(
  import.meta.env.PUBLIC_CIRE_API_URL,
  import.meta.env.PUBLIC_API_URL,
);

export const CIRE_WEB_URL = import.meta.env.PUBLIC_CIRE_WEB_URL ?? "http://localhost:4321";

export const CIRE_MARKETING_URL = import.meta.env.PUBLIC_MARKETING_URL ?? "http://localhost:4323";
