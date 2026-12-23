import { expect, it } from "bun:test";

import { CIRE_REPLAY_COST, replayCireRecords } from "../../src/services/deletion-replay";
import {
  ACCOUNT,
  at,
  bucketWith,
  digestStopped,
  makeDb,
  replayInput,
  run,
  unlinked,
} from "../test-helpers/deletion-replay";

it.each([
  [
    "an unlink",
    [
      digestStopped("w_full", "usr_full", at(0)),
      ...Array.from({ length: 5 }, (_, n) => unlinked("w_full", `gst_${n}`, ACCOUNT, at(n + 1))),
    ],
    CIRE_REPLAY_COST.digestStop + 5 * CIRE_REPLAY_COST.unlink,
  ],
  [
    "a digest stop",
    Array.from({ length: 11 }, (_, n) => digestStopped("w_full", `usr_${n}`, at(n))),
    11 * CIRE_REPLAY_COST.digestStop,
  ],
] as const)(
  "%s that costs exactly what the call has left runs in it",
  async (_n, records, budget) => {
    const result = await run(
      makeDb(),
      replayCireRecords(replayInput(await bucketWith([...records]), { budget })),
    );

    expect(budget).toBe(11);
    expect(result.done).toBe(true);
  },
);
