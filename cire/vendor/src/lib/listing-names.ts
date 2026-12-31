import { type Accessor, createSignal } from "solid-js";

import type { OrgListing } from "./vendor-store";

/** The name each organisation's listing goes by in the directory. */
export interface ListingNames {
  /** The listing's name. Nothing until it is read, or where the organisation owns no listing. */
  readonly nameOf: (orgId: string) => string | undefined;
  /** Reads an organisation's name, once. One that could not be read is asked for again. */
  readonly want: (orgId: string) => void;
  /** Reads it again if it was wanted: its listing has been saved. */
  readonly saved: (orgId: string) => void;
}

/**
 * The listing names a request for help is shown with. cire-api puts the
 * listing's own name on a ticket, not the organisation's, and none while a claim
 * to the listing waits to be confirmed, so the form shows the same.
 */
export function createListingNames(
  read: (orgId: string) => Promise<OrgListing>,
  paused: Accessor<boolean> = () => false,
): ListingNames {
  const [names, setNames] = createSignal<ReadonlyMap<string, string | undefined>>(new Map());
  const latest = new Map<string, number>();

  async function ask(orgId: string) {
    if (paused()) return;
    const mine = (latest.get(orgId) ?? 0) + 1;
    latest.set(orgId, mine);
    try {
      const { listing } = await read(orgId);
      if (latest.get(orgId) !== mine) return;
      const name = listing?.awaitingConfirmation ? undefined : listing?.name;
      setNames((held) => new Map(held).set(orgId, name));
    } catch {
      if (latest.get(orgId) === mine) latest.delete(orgId);
    }
  }

  return {
    nameOf: (orgId) => names().get(orgId),
    want: (orgId) => {
      if (!latest.has(orgId)) void ask(orgId);
    },
    saved: (orgId) => {
      if (latest.has(orgId)) void ask(orgId);
    },
  };
}
