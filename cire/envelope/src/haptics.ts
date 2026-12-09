import { WebHaptics } from "web-haptics";

const PRESET = { open: "success" } as const;

let engine: WebHaptics | undefined;

export function haptic(event: keyof typeof PRESET): void {
  try {
    engine ??= new WebHaptics({ showSwitch: false });
    void engine.trigger(PRESET[event]).catch(() => {});
  } catch {}
}
