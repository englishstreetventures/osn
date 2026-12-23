import type { FramePreview } from "../frame-preview";

const gala: FramePreview = {
  hero: {
    box: "flex-col items-start justify-end p-3",
    panel: "items-start",
    title: "text-left",
  },
  copy: "items-start text-left",
  welcome: {
    card: "rounded-ui-lg m-4 max-w-44 border p-3",
    style: () => ({ "border-color": "var(--color-border)" }),
  },
  eventsRule: true,
};

export default gala;
