import { Modal } from "@shared/ui/ui/modal";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";

/** The page's primary pointer, as `(pointer: …)` reads it. */
export function primaryPointer() {
  return (["fine", "coarse", "none"] as const).find((p) => matchMedia(`(pointer: ${p})`).matches);
}

/** How long a `Modal` takes to open on the page as it stands. */
export async function openingMs() {
  render(() => (
    <Modal open onClose={() => {}} label="Paced">
      <p>Inside</p>
    </Modal>
  ));
  const dialog = await screen.findByRole("dialog", { name: "Paced" });
  await new Promise(requestAnimationFrame);
  const ms = Math.max(
    ...dialog.getAnimations().map((a) => Number(a.effect!.getComputedTiming().duration)),
  );
  cleanup();
  return ms;
}

/** How long an open `Modal` takes to close on the page as it stands. */
export async function closingMs() {
  const [open, setOpen] = createSignal(true);
  render(() => (
    <Modal open={open()} onClose={() => setOpen(false)} label="Closing">
      <p>Inside</p>
    </Modal>
  ));
  const dialog = await screen.findByRole("dialog", { name: "Closing" });
  const running = () => dialog.getAnimations({ subtree: true });
  await Promise.all(running().map((a) => a.finished));
  setOpen(false);
  flush();
  const ms = Math.max(...running().map((a) => Number(a.effect!.getComputedTiming().duration)));
  await Promise.all(running().map((a) => a.finished));
  cleanup();
  return ms;
}
