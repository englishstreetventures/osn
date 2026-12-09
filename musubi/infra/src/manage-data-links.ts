const CIRE_REMOVAL_ROUTE = "/#/remove-data";

/**
 * cire's manage-your-data link: the removal screen on the organiser portal.
 * osn-api answers it to Musubi's Connected apps because the portal's origin
 * is the one its deployment pins to cire's client (`CIRE_ORGANISER_ORIGIN`;
 * `clientAppOrigins` in osn/api/src/services/auth/client-links.ts).
 * scripts/tests/production-operator.test.ts holds the production action's
 * address equal to this, from the production organiser host.
 */
export const cireManageDataUrl = (organiserOrigin: string): string =>
  `${organiserOrigin}${CIRE_REMOVAL_ROUTE}`;
