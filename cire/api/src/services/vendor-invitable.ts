import { directoryVendors, vendors } from "@cire/db";
import { eq, sql } from "drizzle-orm";

import { outerColumn } from "../db";

const listed = outerColumn(directoryVendors.listed);
const ownerOrgId = outerColumn(directoryVendors.ownerOrgId);
const reviewOrgId = outerColumn(directoryVendors.reviewOrgId);
const claimedByProfileId = outerColumn(directoryVendors.claimedByProfileId);
const listedAt = outerColumn(directoryVendors.createdAt);
const addedAt = outerColumn(vendors.createdAt);

/** Joins a vendor in a wedding's CRM to the directory listing it links to. */
export const linkedListing = eq(directoryVendors.id, vendors.directoryVendorId);

/**
 * Whether the vendor's organisers can send its claim invite again: they listed
 * it, and nobody has claimed the listing. For a query that joins `vendors` to
 * `directory_vendors` by {@link linkedListing}.
 *
 * `list-in-directory` makes the listing after the vendor, and adding one from
 * the directory makes the vendor after the listing, so the two creation times,
 * in whole seconds, say which it was. A vendor added in its listing's own
 * second passes.
 */
export const invitable = sql`(${listed} = 'draft' AND ${ownerOrgId} IS NULL AND ${reviewOrgId} IS NULL AND ${claimedByProfileId} IS NULL AND ${addedAt} <= ${listedAt})`;

/** The address on the listing while the vendor is {@link invitable}, else null. */
export const inviteEmail = sql<
  string | null
>`CASE WHEN ${invitable} THEN ${outerColumn(directoryVendors.email)} END`;
