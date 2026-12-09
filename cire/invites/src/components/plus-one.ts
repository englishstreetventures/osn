import type { FamilyMember } from "./types";

/** Whether this member is someone a guest brought, rather than one the couple
 *  invited. An API that predates the field sends no `plusOneOf`: an ordinary
 *  member. */
export function isPlusOne(member: Pick<FamilyMember, "plusOneOf">): boolean {
  return typeof member.plusOneOf === "string";
}

/** The household as the couple invited it — plus-ones left out. What the
 *  greeting names, what completeness counts, and whose seat can be linked. */
export function invitedMembers<T extends Pick<FamilyMember, "plusOneOf">>(
  members: readonly T[],
): T[] {
  return members.filter((m) => !isPlusOne(m));
}
