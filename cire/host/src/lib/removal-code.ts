import { keepCode } from "./account-removal";
import { parseRoute, serializeRoute } from "./dashboard-route";

/** Keeps the code the address carries and rewrites the address without it; the code, or undefined. */
export function takeRemovalCode(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const route = parseRoute(window.location.hash);
  if (route.view !== "remove-data") return undefined;
  if (route.code !== undefined) keepCode(route.code);
  const canonical = serializeRoute(route);
  if (window.location.hash !== canonical) {
    history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}${canonical}`,
    );
  }
  return route.code;
}
