import type { VisibilitySection } from "@cire/theme";

import type { ImageCrop } from "../components/image-crop";
import type { InviteTheme } from "../components/invite-theme";

/**
 * Hero display sliders the organiser picked, as they arrive from the public
 * invite endpoint (migration 0018 replaced the coarse `blurred|regular` /
 * `none|solid` enums). Always concrete (the API coalesces a missing row to the
 * today's-look default). Mirrors `HeroDisplay` in `cire/api/src/services/invite.ts`.
 *
 *  - `blur` (0–40): the hero backdrop's Gaussian blur — applied SERVER-SIDE on
 *    the `hero-bg` variant (the value lives on the row; the guest just requests
 *    `hero-bg` and gets back the right radius). 28 = today's soft look; 0 = sharp.
 *  - `titleBackdrop.opacity` (0–100): opacity (÷100) of the legibility panel
 *    behind the hero title block. 0 (default) ⇒ no panel (just the radial scrim).
 *  - `titleBackdrop.blur` (0–20): frosted-glass `backdrop-filter` blur in px
 *    behind the title. 0 (default) ⇒ no frost.
 */
export interface HeroDisplay {
  blur: number;
  titleBackdrop: { opacity: number; blur: number };
}

export interface InviteCustomisation {
  hero: {
    title: string | null;
    subtitle: string | null;
    imageUrl: string | null;
    imageCrop?: ImageCrop | null;
    imageCropMobile?: ImageCrop | null;
  };
  story: {
    eyebrow: string | null;
    heading: string | null;
    body: string | null;
    imageUrl: string | null;
    imageCrop?: ImageCrop | null;
  };
  details?: { eyebrow: string | null; heading: string | null };
  welcome?: { message: string | null };
  registry?: { eyebrow: string | null; heading: string | null; body: string | null };
  heroDisplay: HeroDisplay;
  theme: InviteTheme;
  /**
   * The hero and Our Story visibility switches (migration 0063). A switched-off
   * section renders nothing even with content. Optional, and each key optional,
   * so a payload from an API older than the switches reads every section as on
   * (`sectionState` in `@cire/theme`). The closing section's and the FAQ's
   * switches are not here: they ride the claim response with those sections.
   */
  visibility?: Partial<Record<Exclude<VisibilitySection, "footer" | "faq">, boolean>>;
  /** Which design pack renders this invite (0045). Optional so payloads from
   *  an older API deploy still parse; resolve through `resolveDesignId`. */
  designId?: string;
  /**
   * The envelope guests open the invite from, or `null` for none. cire-api
   * serves only a catalog id the wedding is entitled to. Optional, as
   * `designId` is, so a payload from an API older than envelopes parses and
   * shows none.
   */
  envelopeId?: string | null;
}

/**
 * The data contract every design pack's `Document.astro` receives — the same
 * data regardless of design. Claim flow and `ClaimResult` stay design-agnostic.
 */
export interface InviteDesignProps {
  /** cire-api origin the islands fetch from at runtime. */
  apiUrl: string;
  /** The wedding slug resolved from the request path; threaded to the islands. */
  slug: string;
  /** Invite customisation fetched server-side for this slug (per request). */
  initialInvite: InviteCustomisation | null;
  /** Canonical guest-site origin for share metadata (PUBLIC_SITE_URL). */
  siteUrl?: string;
}
