import type { OrbProps } from "@shared/ui/ui/orb";
import { type Component, createSignal, onSettled, Show } from "solid-js";

/**
 * The 64px orb on `/authorize`'s splash, 24px above the app's logo, or its name
 * where it has none. The orb is a chunk of its own; its room is held until it
 * lands, and stays empty if it never does.
 */
export function SplashOrb() {
  const [loaded, setLoaded] = createSignal<Component<OrbProps>>();
  onSettled(() => {
    import("@shared/ui/ui/orb").then(
      (module) => setLoaded(() => module.Orb),
      () => {},
    );
  });
  return (
    <div aria-hidden="true" class="text-foreground mb-6 size-16">
      <Show when={loaded()} keyed>
        {(Orb) => <Orb size={64} state="working" />}
      </Show>
    </div>
  );
}
