import { createHash } from "node:crypto";

import type { BrowserContext } from "@playwright/test";

import { CIRE_ORGANISER, DB_FILES, ORIGINS } from "../../src/config";
import { suiteNow, writeRow } from "./fixtures";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Who a held session belongs to, as cire-api stores it. */
export interface SessionHolder {
  readonly profileId: string;
  readonly email: string;
  readonly handle: string;
  readonly name: string;
}

/**
 * Holds a cire session in `context` with no sign-in, which the suite has few
 * of: a row cire-api reads as `holder`'s, the dev organiser's unless another is
 * passed, and the cookie that names it. The host and the vendor portals both
 * take it. `name` keeps one session apart from another.
 */
export async function holdOrganiserSession(
  context: BrowserContext,
  name: string,
  holder: SessionHolder = CIRE_ORGANISER,
): Promise<void> {
  const now = Math.floor(suiteNow() / 1000);
  const token = `e2e-${name}-organiser-session`;
  writeRow(
    DB_FILES.cire,
    "INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, email, handle, display_name, avatar_url, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)",
    `oss_e2e_${name}`,
    sha256(token),
    holder.profileId,
    `sub_${holder.profileId}`,
    holder.email,
    holder.handle,
    holder.name,
    now + 24 * 60 * 60,
    now,
  );
  await context.addCookies([
    {
      name: "cire_org_session",
      value: token,
      url: ORIGINS.cireApi,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}

/** Writes a wedding the dev organiser owns, for a flow that needs one of its own. */
export function writeWedding(wedding: {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly ownerHostId: string;
  readonly month?: string;
  readonly tier?: "ivory" | "gold";
}): void {
  const now = Math.floor(suiteNow() / 1000);
  writeRow(
    DB_FILES.cire,
    "INSERT INTO weddings (id, slug, display_name, tier, tier_source, tier_granted_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'comp', 'script:e2e-seed', ?, ?)",
    wedding.id,
    wedding.slug,
    wedding.name,
    wedding.tier ?? "ivory",
    now,
    now,
  );
  if (wedding.month !== undefined) {
    writeRow(
      DB_FILES.cire,
      "UPDATE weddings SET wedding_month = ? WHERE id = ?",
      wedding.month,
      wedding.id,
    );
  }
  writeHost({
    id: wedding.ownerHostId,
    weddingId: wedding.id,
    profileId: CIRE_ORGANISER.profileId,
    role: "owner",
  });
}

/** Writes a seat on a wedding. */
export function writeHost(host: {
  readonly id: string;
  readonly weddingId: string;
  readonly profileId: string;
  readonly role: "owner" | "editor" | "viewer" | "helper";
}): void {
  writeRow(
    DB_FILES.cire,
    "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    host.id,
    host.weddingId,
    host.profileId,
    CIRE_ORGANISER.profileId,
    host.role,
    Math.floor(suiteNow() / 1000),
  );
}
