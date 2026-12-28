/** Which part of a wedding a change wrote, and a revert of it puts back. */
export type ChangeScope = "both" | "events" | "guests";

/** A change, as far as {@link revertReach} asks. */
export interface PastChange {
  readonly scope: ChangeScope;
  readonly status: "preview" | "applied" | "reverted";
  readonly uploadedAt: number;
  readonly appliedAt: number | null;
  readonly revertedAt: number | null;
}

/** What a revert does to the other changes: see {@link revertReach}. */
export interface RevertReach {
  readonly undoes: number;
  readonly allLater: boolean;
  readonly bringsBack: number;
}

const touch = (a: ChangeScope, b: ChangeScope) => a === "both" || b === "both" || a === b;

function reachIn<Change extends PastChange>(
  half: "events" | "guests",
  target: Change,
  newestFirst: readonly Change[],
) {
  const steps = newestFirst.toReversed().flatMap((change) => {
    const { status, uploadedAt, appliedAt, revertedAt } = change;
    if (!touch(half, change.scope) || status === "preview") return [];
    const applied = { change, reverts: false, at: appliedAt ?? uploadedAt };
    if (status === "applied") return [applied];
    return revertedAt === null ? [] : [applied, { change, reverts: true, at: revertedAt }];
  });
  const before = new Map<Change, readonly Change[]>();
  let inForce: readonly Change[] = [];
  for (const { change, reverts } of steps.toSorted((a, b) => a.at - b.at)) {
    if (reverts) inForce = before.get(change) ?? inForce;
    else {
      before.set(change, inForce);
      inForce = [...inForce, change];
    }
  }
  const then = before.get(target) ?? [];
  return {
    undoes: inForce.filter((change) => change !== target && !then.includes(change)),
    bringsBack: then.filter((change) => !inForce.includes(change)),
  };
}

/**
 * What a revert of `target` does to the wedding's other changes, given its
 * history newest first. A revert puts a whole half of the wedding back to the
 * moment before the change, so it `undoes` the changes in force now that were
 * not then (`allLater`, unless one of them is older than the target), and
 * `bringsBack` the ones an earlier revert has undone that were in force then.
 * A row's status alone cannot say: a revert marks its own row, not those it
 * undid.
 */
export function revertReach<Change extends PastChange>(
  target: Change,
  newestFirst: readonly Change[],
): RevertReach {
  const halves = (["events", "guests"] as const)
    .filter((half) => touch(half, target.scope))
    .map((half) => reachIn(half, target, newestFirst));
  const undoes = new Set(halves.flatMap((half) => half.undoes));
  const at = newestFirst.indexOf(target);
  return {
    undoes: undoes.size,
    allLater: [...undoes].every((change) => newestFirst.indexOf(change) < at),
    bringsBack: new Set(halves.flatMap((half) => half.bringsBack)).size,
  };
}
