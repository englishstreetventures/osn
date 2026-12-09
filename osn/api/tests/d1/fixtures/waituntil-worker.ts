import { Effect } from "effect";

import {
  CurrentBackgroundSink,
  currentBackgroundSink,
  forkBackground,
  withBackgroundSink,
} from "../../../src/lib/background";

const WORK_MS = 250;

const run = <A, E>(eff: Effect.Effect<A, E>): Promise<A> => {
  const sink = currentBackgroundSink();
  return Effect.runPromise(sink ? Effect.provideService(eff, CurrentBackgroundSink, sink) : eff);
};

let sendCompleted = false;
let handedToWaitUntil = 0;

export default {
  async fetch(request: Request, _env: unknown, ctx: { waitUntil: (p: Promise<unknown>) => void }) {
    const url = new URL(request.url);

    if (url.pathname === "/state") {
      return Response.json({ sendCompleted, handedToWaitUntil });
    }

    sendCompleted = false;
    handedToWaitUntil = 0;

    const bypass = url.searchParams.get("mode") === "bypass";

    const counting = {
      waitUntil: (p: Promise<unknown>) => {
        handedToWaitUntil += 1;
        ctx.waitUntil(p);
      },
    };

    const work = Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(() => {
            sendCompleted = true;
            resolve();
          }, WORK_MS);
        }),
    );

    const body = await withBackgroundSink(counting, async () => {
      await run(bypass ? Effect.asVoid(Effect.forkDetach(work)) : forkBackground(work));
      return { completedAtResponse: sendCompleted };
    });

    return Response.json({ ...body, handedToWaitUntil });
  },
};
