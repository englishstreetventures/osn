import { type Component, createSignal, lazy, Loading, onSettled, Show } from "solid-js";

import { fetchGiftRegistrySummary, type GiftRegistrySummary } from "../../lib/gift-registry-read";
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
  /** Validated CSS-variable map for this section's surface (`sectionVars(theme, "registry")`). */
  themeVars?: Record<string, string>;
}

export function GiftRegistryTeaserIsland(props: GiftRegistryTeaserIslandProps) {
  const [summary, setSummary] = createSignal<GiftRegistrySummary | null>(null);

  let newest = 0;

  async function load(): Promise<void> {
    const ask = ++newest;
    if (!hasClaimedHint()) {
      setSummary(null);
      return;
    }
    const result = await fetchGiftRegistrySummary(props.apiUrl, props.slug);
    if (ask !== newest) return;
    if (!hasClaimedHint() || result.kind === "signed-out" || result.kind === "hidden") {
      setSummary(null);
    } else if (result.kind === "ok") setSummary(result.summary);
  }

  onSettled(() => {
    void load();
    const onSessionChange = () => void load();
    window.addEventListener(CLAIM_SESSION_EVENT, onSessionChange);
    return () => window.removeEventListener(CLAIM_SESSION_EVENT, onSessionChange);
  });

  return (
    <div data-gift-teaser-island>
      <Show when={summary()}>
        {(found) => (
          <Loading fallback={null}>
            <GiftRegistryTeaser
              apiUrl={props.apiUrl}
              slug={props.slug}
              summary={found()}
              eyebrow={props.eyebrow}
              heading={props.heading}
              themeVars={props.themeVars}
            />
          </Loading>
        )}
      </Show>
    </div>
  );
}
