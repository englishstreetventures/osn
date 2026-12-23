import type { FramePreview } from "../frame-preview";

function Arch() {
  return (
    <div
      aria-hidden="true"
      data-preview-arch
      class="rounded-t-ui-pill pointer-events-none absolute inset-x-4 top-2.5 bottom-2.5 border"
      style={{ "border-color": "var(--color-border)" }}
    />
  );
}

const atelier: FramePreview = {
  hero: {
    box: "items-center justify-center",
    panel: "items-center justify-center",
    title: "text-center",
    ornament: Arch,
  },
  copy: "items-center text-center",
  welcome: {
    card: "rounded-ui-lg mx-auto my-4 max-w-48 border p-3",
    style: (surface) => ({
      "border-color": "var(--color-border)",
      "box-shadow": `inset 0 0 0 3px ${surface}, inset 0 0 0 4px var(--color-border)`,
    }),
  },
  eventsRule: true,
};

export default atelier;
