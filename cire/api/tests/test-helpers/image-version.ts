import type { createApp } from "../../src/app";
import { appRequest } from "../test-helpers";

type App = ReturnType<typeof createApp>;

/** The `?v=` of a photo's URL: what the portal sends to name the photo a crop was drawn on. */
export function versionIn(imageUrl: string | null | undefined): string {
  const version = imageUrl ? new URL(imageUrl, "https://api.test").searchParams.get("v") : null;
  if (!version) throw new Error(`no photo version in ${String(imageUrl)}`);
  return version;
}

/**
 * The version of the photo stored at an organiser image path now, read the way
 * the portal reads it: `…/invite/image/<slot>` or `…/events/<eventId>/image`.
 */
export async function imageVersionAt(
  app: App,
  imagePath: string,
  headers: Record<string, string>,
): Promise<string> {
  const invite = /^(.*\/invite)\/image\/(\w+)$/.exec(imagePath);
  if (invite) {
    const res = await appRequest(app, invite[1]!, { headers });
    const body = (await res.json()) as Record<string, { imageUrl: string | null }>;
    return versionIn(body[invite[2]!]?.imageUrl);
  }
  const event = /^(.*\/events)\/([^/]+)\/image$/.exec(imagePath);
  if (!event) throw new Error(`not an image path: ${imagePath}`);
  const res = await appRequest(app, event[1]!, { headers });
  const rows = (await res.json()) as { id: string; imageUrl: string | null }[];
  return versionIn(rows.find((row) => row.id === decodeURIComponent(event[2]!))?.imageUrl);
}
