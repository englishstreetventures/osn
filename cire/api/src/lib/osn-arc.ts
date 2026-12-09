import { verifyOsnArcToken } from "@shared/osn-auth-client/arc";

/** cire-api's audience on osn-api's tokens. */
export const CIRE_ARC_AUDIENCE = "cire-api";

/**
 * The scopes cire-api lets osn-api use: an account deletion's preview, its
 * erasure, and the person's section of their account export. Each route asks
 * for its own scope, so a token for one opens no other.
 */
export const OSN_ARC_SCOPES = {
  deletionPreview: "account:deletion-preview",
  erase: "account:erase",
  export: "account:export",
} as const;

const PERMITTED: ReadonlySet<string> = new Set(Object.values(OSN_ARC_SCOPES));

/** Where cire-api finds osn-api's keys, and the secret that gates fetching them. */
export interface CireOsnArc {
  /** osn-api's origin (`OSN_ISSUER_URL`), whose published keys sign its tokens. */
  readonly osnIssuer: string;
  /** `OSN_ARC_KID_SECRET`, when cire-api holds it. */
  readonly kidSecret: string | undefined;
}

/** Whether `authorization` carries a token osn-api signed for cire-api with `scope`. */
export async function osnArcAdmits(
  authorization: string | null | undefined,
  { osnIssuer, kidSecret }: CireOsnArc,
  scope: (typeof OSN_ARC_SCOPES)[keyof typeof OSN_ARC_SCOPES],
): Promise<boolean> {
  const verdict = await verifyOsnArcToken(
    authorization ?? undefined,
    { osnIssuer, kidSecret },
    { audience: CIRE_ARC_AUDIENCE, scope, allowedScopes: PERMITTED },
  );
  return verdict.ok;
}
