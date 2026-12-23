import type { OidcConnection } from "@osn/client";

import { followableLink } from "./account-deletion";

/**
 * A Settings → Connected apps row's kind, which sets its placeholder's
 * height: `link` when the row draws its app's removal link on a line of its
 * own, `handle` when it says whose row it is on a line under the app's name,
 * `handle-link` when it draws both, and `plain` when it draws neither.
 */
export type AppRowKind = "plain" | "link" | "handle" | "handle-link";

/** Whether `app` has another row in `apps`, so that each says which profile it is for. */
export function isRepeated(
  app: Pick<OidcConnection, "clientId">,
  apps: readonly Pick<OidcConnection, "clientId">[],
): boolean {
  return apps.filter((other) => other.clientId === app.clientId).length > 1;
}

/**
 * Where a Connected apps row's "Remove my data from <app>" link goes, or null
 * for no link: the app sent its own screen for removing a person's data, at an
 * address the page follows (`followableLink`), and has a name the link can say.
 */
export function removalLink(
  app: Pick<OidcConnection, "clientName" | "manageDataUrl">,
): string | null {
  return app.clientName === null ? null : followableLink(app.manageDataUrl);
}

/** The kind of row each of `apps` draws, in order, for the page cache to keep for its placeholders. */
export function appRowKinds(
  apps: readonly Pick<OidcConnection, "clientId" | "clientName" | "manageDataUrl">[],
): AppRowKind[] {
  return apps.map((app) => {
    const hasLink = removalLink(app) !== null;
    if (isRepeated(app, apps)) return hasLink ? "handle-link" : "handle";
    return hasLink ? "link" : "plain";
  });
}
