import { createSharedSignal } from "./shared-signal";
import { createWriteQueue } from "./write-queue";

let queue = createWriteQueue();

/** The turn of a write to one vendor: {@link createWriteQueue}. Held for the page, so a write outlives the view that sent it. */
export const inVendorTurn: typeof queue = (vendorId, send) => queue(vendorId, send);

const [invitesOut, setInvitesOut] = createSharedSignal<ReadonlySet<string>>(new Set());

/** Whether a vendor's listing or invite is out, whichever view sent it. */
export const isInviteOut = (vendorId: string): boolean => invitesOut().has(vendorId);

/** Marks a vendor's listing or invite as out until the function it returns is called. */
export function holdInvite(vendorId: string): () => void {
  setInvitesOut((out) => new Set(out).add(vendorId));
  return () => setInvitesOut((out) => new Set([...out].filter((id) => id !== vendorId)));
}

/** Test-only: forget every write that is out. */
export function __resetVendorTurns(): void {
  queue = createWriteQueue();
  setInvitesOut(new Set<string>());
}
