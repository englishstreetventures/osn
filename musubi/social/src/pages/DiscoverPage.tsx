import { describeAuthError, type Suggestion } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { Button, buttonVariants } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Notice } from "@shared/ui/ui/notice";
import { A } from "@solidjs/router";
import { createSignal, For, Show } from "solid-js";

import { ProfileAvatar } from "../components/Avatars";
import { EmptyNote } from "../components/EmptyNote";
import { ResponsiveSkeleton } from "../components/ResponsiveSkeleton";
import { SignedOutNote } from "../components/SignedOutNote";
import { graphClient } from "../lib/api";
import { scopeMark } from "../lib/page-cache";
import { sentRequests, suggestions } from "../lib/page-data";
import { usePageTitle } from "../lib/page-title";

/**
 * The line under a suggested profile explaining why they're being suggested.
 * Mutual connections are the stronger signal and win the label; a shared
 * organisation is what a brand-new account has instead.
 */
function suggestionReason(suggestion: Suggestion): string {
  if (suggestion.reason === "mutual_connections") {
    return `${suggestion.mutualCount} mutual connection${suggestion.mutualCount === 1 ? "" : "s"}`;
  }
  return suggestion.sharedOrganisation
    ? `Also in ${suggestion.sharedOrganisation.name}`
    : "Suggested for you";
}

/** The route's preload. */
export function preloadDiscover(): void {
  suggestions.preload();
}

export function DiscoverPage() {
  const { session } = useAuth();
  usePageTitle(() => "Discover");

  // Through the page cache: shown again, the last suggestions draw at once
  // and are read again behind them.
  const recommendations = suggestions.use(() => []);

  const [sending, setSending] = createSignal<Set<string>>(new Set());
  /** A refused Connect: who it was for, then the copy map's sentence. */
  const [failure, setFailure] = createSignal<string | null>(null);

  /**
   * Busy from the press. Waits for any read of the suggestions that is out,
   * and sends nothing for a card that read removed (`DESIGN.md` §Empty
   * states). A card asked is taken off at once: osn-api suggests nobody with
   * a request in flight. A refusal is a line above the cards, cleared by the
   * next press.
   */
  async function connect(handle: string) {
    if (sending().has(handle)) return;
    setFailure(null);
    setSending((s) => new Set(s).add(handle));
    try {
      const mark = scopeMark();
      const shown = await recommendations.settled();
      if (!shown?.suggestions.some((s) => s.handle === handle)) return;
      await graphClient.sendConnectionRequest(handle);
      toast.success(`Request sent to @${handle}`);
      suggestions.update(
        [],
        (value) => ({
          ...value,
          suggestions: value.suggestions.filter((s) => s.handle !== handle),
        }),
        mark,
      );
      suggestions.invalidate();
      sentRequests.invalidate();
    } catch (err) {
      setFailure(`Couldn't send a request to @${handle}. ${describeAuthError(err)}`);
    } finally {
      setSending((s) => {
        const next = new Set(s);
        next.delete(handle);
        return next;
      });
    }
  }

  return (
    <main class="mx-auto w-full max-w-2xl px-4 py-6 md:px-8 md:py-8">
      <div class="mb-6">
        <h1 class="text-foreground text-display font-medium">Discover</h1>
        <p class="text-muted-foreground text-body mt-1">
          People you may know, from mutual connections and shared organisations.
        </p>
      </div>

      <Show when={session()} fallback={<SignedOutNote>Sign in to discover people.</SignedOutNote>}>
        <Show when={failure()}>
          {(line) => (
            <Notice tone="danger" size="inline" alert class="mb-4">
              {line()}
            </Notice>
          )}
        </Show>
        <div aria-busy={recommendations.busy || undefined}>
          <Show
            when={recommendations()}
            fallback={
              <div class="grid gap-3 md:grid-cols-2">
                {/* As many as the page last landed, one when nothing is known. */}
                {Array.from({ length: recommendations.rows }, () => (
                  // A card is 114px, and 126px below `md`, where Connect
                  // takes the touch height.
                  <ResponsiveSkeleton standsFor="card" height={28.5} phoneHeight={31.5} />
                ))}
              </div>
            }
          >
            <Show
              when={(recommendations()?.suggestions.length ?? 0) > 0}
              fallback={
                <EmptyNote>
                  No suggestions yet.{" "}
                  <A href="/search" class={buttonVariants({ variant: "link", size: "inline" })}>
                    Search for someone
                  </A>
                  , or join an organisation to find people you already share one with.
                </EmptyNote>
              }
            >
              <div class="grid gap-3 md:grid-cols-2">
                <For each={recommendations()?.suggestions}>
                  {(suggestion) => (
                    // A card, not a row: the tile itself is not a control (its
                    // Connect button is), so it takes no hover wash.
                    <Card padding="sm" class="flex flex-col gap-3">
                      <div class="flex items-center gap-3">
                        <ProfileAvatar profile={suggestion} class="size-10" decorative />
                        <div class="min-w-0 flex-1">
                          <p class="text-foreground text-title truncate font-medium">
                            {suggestion.displayName || `@${suggestion.handle}`}
                          </p>
                          <Show when={suggestion.displayName}>
                            <p class="text-muted-foreground text-meta truncate">
                              @{suggestion.handle}
                            </p>
                          </Show>
                        </div>
                      </div>
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-muted-foreground text-meta min-w-0 truncate">
                          {suggestionReason(suggestion)}
                        </span>
                        <Button
                          size="sm"
                          class="h-7 max-md:h-10"
                          busy={sending().has(suggestion.handle)}
                          onClick={() => connect(suggestion.handle)}
                        >
                          {sending().has(suggestion.handle) ? "Sending…" : "Connect"}
                        </Button>
                      </div>
                    </Card>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </div>
      </Show>
    </main>
  );
}
