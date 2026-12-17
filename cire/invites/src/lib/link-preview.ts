import { heroState } from "../components/invite-emptiness";
import { variantSrc } from "../components/invite-images";
import type { InviteCustomisation } from "../designs/types";

/** The fixed preview image, served from `public/`, for a wedding with no shown hero photo. */
export const LINK_PREVIEW_IMAGE_PATH = "/link-preview.png";

/** Pixel size of {@link LINK_PREVIEW_IMAGE_PATH}; `scripts/link-preview.ts` draws it at this size. */
export const LINK_PREVIEW_IMAGE_SIZE = { width: 1200, height: 630 } as const;

/** The card's description line: the same for every wedding, so it can never carry guest data. */
export const LINK_PREVIEW_DESCRIPTION = "Open your invitation and RSVP.";

/** Alt text for the fixed seal card. */
export const LINK_PREVIEW_SEAL_ALT = "An ivory envelope closed with a crimson wax seal";

/** Alt text for the couple's hero photo, which the guest site shows without a caption. */
export const LINK_PREVIEW_HERO_ALT = "The couple's photo from their invitation";

/** One `<meta>` element of the link-preview head. */
export interface LinkPreviewTag {
  readonly attr: "property" | "name";
  readonly key: string;
  readonly content: string;
}

interface LinkPreviewInput {
  /** The invite payload the page rendered from, or null when the read failed. */
  readonly invite: Pick<InviteCustomisation, "hero" | "visibility"> | null;
  /** The page's own `<title>`, which the card repeats. */
  readonly title: string;
  /** The page's canonical path, built from the slug: never the request's own, which can carry `?code=`. */
  readonly path: string;
  /** The guest site's origin (`PUBLIC_SITE_URL`, else the request's own). */
  readonly siteOrigin: string;
  /** The cire-api origin the hero photo is served from. */
  readonly apiUrl: string;
}

/**
 * The Open Graph and Twitter tags a messaging app reads to unfurl a shared
 * invitation or gift-list link. Built only from the public invite payload and
 * the caller's title and canonical path. The image is the couple's hero photo
 * when the invitation shows one, else the fixed seal card.
 */
export function linkPreviewTags({
  invite,
  title,
  path,
  siteOrigin,
  apiUrl,
}: LinkPreviewInput): LinkPreviewTag[] {
  const site = siteOrigin.replace(/\/+$/, "");
  const hero = invite?.hero;
  const heroImage =
    hero?.imageUrl && heroState(invite?.visibility?.hero, hero) === "shown" ? hero.imageUrl : null;
  const og = (key: string, content: string): LinkPreviewTag => ({
    attr: "property",
    key,
    content,
  });
  const image = heroImage
    ? [
        og("og:image", variantSrc(`${apiUrl}${heroImage}`, "card")),
        og("og:image:alt", LINK_PREVIEW_HERO_ALT),
      ]
    : [
        og("og:image", `${site}${LINK_PREVIEW_IMAGE_PATH}`),
        og("og:image:alt", LINK_PREVIEW_SEAL_ALT),
        og("og:image:type", "image/png"),
        og("og:image:width", String(LINK_PREVIEW_IMAGE_SIZE.width)),
        og("og:image:height", String(LINK_PREVIEW_IMAGE_SIZE.height)),
      ];
  return [
    og("og:type", "website"),
    og("og:title", title),
    og("og:description", LINK_PREVIEW_DESCRIPTION),
    og("og:url", `${site}${path}`),
    ...image,
    { attr: "name", key: "twitter:card", content: "summary_large_image" },
    {
      attr: "name",
      key: "twitter:image:alt",
      content: heroImage ? LINK_PREVIEW_HERO_ALT : LINK_PREVIEW_SEAL_ALT,
    },
  ];
}
