import type { AuthFetch } from "./api";
import type { HostSeat } from "./hosts-store";
import { readWeddingJson } from "./wedding-read";
import { normaliseWeddingRole } from "./wedding-roles";

/**
 * Everyone seated on the wedding, for {@link ensureHostsLoaded}. A role this
 * portal does not know reads as the narrowest there is. A refusal throws, as
 * {@link readWeddingJson} says.
 */
export async function fetchSeats(authFetch: AuthFetch, weddingId: string): Promise<HostSeat[]> {
  const { hosts } = await readWeddingJson<{ hosts: HostSeat[] }>(authFetch, weddingId, "/hosts");
  for (const seat of hosts) seat.role = normaliseWeddingRole(seat.role);
  return hosts;
}
