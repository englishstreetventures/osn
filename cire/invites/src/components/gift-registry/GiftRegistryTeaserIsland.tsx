import { createSignal, lazy, onCleanup, onMount, Show, Suspense, type Component } from "solid-js";

import { fetchGiftRegistry, type GiftRegistry } from "../../lib/gift-registry-read";
import { CLAIM_SESSION_EVENT, hasClaimedHint } from "../claim-session";
import type { GiftRegistryTeaserProps } from "./GiftRegistryTeaser";

const GiftRegistryTeaser: Component<GiftRegistryTeaserProps> = import.meta.env.SSR
  ? () => null
  : lazy(() => import("./GiftRegistryTeaser").then((m) => ({ default: m.GiftRegistryTeaser })));

interface GiftRegistryTeaserIslandProps {
  /** cire-api origin. */
  apiUrl: string;
  /** The wedding this invite renders. */
  slug: string;
  /** Section copy from the invite payload; `null` ⇒ the built-in default. */
  eyebrow?: string | null;
  heading?: string | null;
  body?: string | null;
  /** Validated CSS-variable map for this section's surface (`sectionVars(theme, "registry")`). */
  themeVars?: Record<string, string>;
}

export function GiftRegistryTeaserIsland(props: GiftRegistryTeaserIslandProps) {
  const [registry, setRegistry] = createSignal<GiftRegistry | null>(null);

  async function load(): Promise<void> {
    if (!hasClaimedHint()) {
      setRegistry(null);
      return;
    }
    const result = await fetchGiftRegistry(props.apiUrl, props.slug);
    if (result.kind === "ok") setRegistry(result.registry);
    else if (result.kind === "signed-out" || result.kind === "hidden") setRegistry(null);
  }

  onMount(() => {
    void load();
    const onSessionChange = () => void load();
    window.addEventListener(CLAIM_SESSION_EVENT, onSessionChange);
    onCleanup(() => window.removeEventListener(CLAIM_SESSION_EVENT, onSessionChange));
  });

  return (
    <div data-gift-teaser-island>
      <Show when={registry()}>
        {(list) => (
          <Suspense fallback={null}>
            <GiftRegistryTeaser
              apiUrl={props.apiUrl}
              slug={props.slug}
              registry={list()}
              eyebrow={props.eyebrow}
              heading={props.heading}
              body={props.body}
              themeVars={props.themeVars}
            />
          </Suspense>
        )}
      </Show>
    </div>
  );
}
