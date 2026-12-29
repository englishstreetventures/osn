import { epochMilliseconds } from "@shared/temporal/now";

/** Longest we wait on the post-claim chunk before revealing without its cards. */
export const CARD_CHUNK_TIMEOUT_MS = 1500;

/** Longest we then wait for SolidJS to paint the resolved cards into the DOM. */
export const CARD_RENDER_TIMEOUT_MS = 300;

const POLL_INTERVAL_MS = 16;

interface CancellableSleep {
  readonly elapsed: Promise<void>;
  readonly cancel: () => void;
}

function sleep(ms: number): CancellableSleep {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const elapsed = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return { elapsed, cancel: () => clearTimeout(timer) };
}

export async function awaitEventCards(
  preload: () => Promise<void>,
  getSection: () => HTMLElement | undefined,
): Promise<void> {
  const cap = sleep(CARD_CHUNK_TIMEOUT_MS);
  const loaded = await Promise.race([
    preload().then(
      () => true,
      () => false,
    ),
    cap.elapsed.then(() => false),
  ]);
  cap.cancel();

  if (!loaded) return;

  const deadline = epochMilliseconds() + CARD_RENDER_TIMEOUT_MS;
  while (epochMilliseconds() < deadline) {
    if (getSection()?.querySelector("[data-event-card]")) return;
    // eslint-disable-next-line no-await-in-loop
    await sleep(POLL_INTERVAL_MS).elapsed;
  }
}
