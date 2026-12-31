import { buttonClass } from "@cire/ui/button";
import Wordmark from "@cire/ui/wordmark";
import type { RpSession } from "@shared/rp-auth";
import { Chip } from "@shared/ui/ui/chip";
import { Tooltip } from "@shared/ui/ui/tooltip";
import { onSettled, Show } from "solid-js";

import { normaliseWeddingRole, ROLE_COPY, surfacesFor } from "../lib/wedding-roles";
import type { WeddingSummary } from "../lib/wedding-summary";
import { Search } from "./icons";
import PreviewInviteButton from "./PreviewInviteButton";
import ProfileMenu from "./ProfileMenu";
import WeddingSwitcher from "./WeddingSwitcher";

/**
 * The portal's only chrome.
 *
 * It replaces four stacked bands — an Astro masthead, a portal nav row, a
 * per-wedding header, and the sub-tab strip — with one sticky row. The design
 * law it enforces: **the container is continuous; only its contents change.**
 * Nothing below it is chrome, so the first thing under the bar is always the
 * thing the host came for.
 *
 * Reading left to right it answers three questions in order: whose product
 * (wordmark), which wedding (switcher + role), and what can I do from anywhere
 * (palette, preview, account). The wordmark doubles as the way home, which is
 * why its accessible name says so — a logo that navigates and doesn't announce
 * it is a trap for anyone not looking at it.
 *
 * Sticky rather than fixed so it participates in flow and the page below needs
 * no compensating top padding; on a phone held sideways it scrolls away with
 * the page (`short`). What stands on the left keeps to its own half of the bar,
 * so a long wedding name is cut short before the middle of the window.
 * `overflow-x: clip` (not `hidden`) on the
 * document is load-bearing for that: `hidden` would make the document a scroll
 * container and strand the bar mid-page.
 */
export default function TopBar(props: {
  session: RpSession | null | undefined;
  /** The open wedding, or null on the wedding list and the security view. */
  wedding: WeddingSummary | null;
  weddings: WeddingSummary[];
  /** What the bar names when no wedding is open — "All weddings", "Security".
   *  Empty while a wedding is on its way: the bar is the wordmark alone. */
  sectionLabel: string;
  onWedding: (wedding: WeddingSummary) => void;
  onAll: () => void;
  /** Opens Help. Absent while Help is closed. */
  onHelp?: (() => void) | undefined;
  /** The Help row is under the pointer, or highlighted: a press may follow. */
  onHelpNear?: () => void;
  unreadAnswers?: number;
  onSecurity: () => void;
  onRemoveData: () => void;
  onSignOut: () => void;
  onOpenPalette: () => void;
}) {
  onSettled(() => {
    document.getElementById("boot-chrome")?.remove();
  });

  const role = () => {
    const wedding = props.wedding;
    return wedding ? normaliseWeddingRole(wedding.role) : null;
  };

  const previewable = () => {
    const wedding = props.wedding;
    const known = role();
    return wedding && known && surfacesFor(known).canOpenDashboard ? wedding : null;
  };

  return (
    <header class="border-border bg-bg/95 short:relative sticky top-0 z-30 border-b backdrop-blur-md">
      <div class="page-frame flex h-[calc(var(--top-bar-h)-1px)] items-center gap-2 @max-[20rem]/frame:gap-1">
        <div class="flex min-w-0 items-center gap-2 @max-[20rem]/frame:gap-1 @2xl/frame:max-w-[calc(50%-1rem)]">
          <div class={`contents ${props.wedding ? "@max-[12rem]/frame:hidden" : ""}`}>
            <Wordmark label="Cire — all weddings" onClick={() => props.onAll()} />
          </div>

          <Show when={props.wedding || props.sectionLabel}>
            <span
              aria-hidden="true"
              class="bg-border h-5 w-px shrink-0 @max-[20rem]/frame:hidden"
            />
          </Show>

          <Show
            when={props.wedding}
            fallback={
              <span class="font-body text-text-muted text-ui-xs tracking-ui-widest min-w-0 truncate px-2 uppercase @max-[20rem]/frame:px-1 @max-[20rem]/frame:tracking-normal @max-[20rem]/frame:whitespace-normal @max-[20rem]/frame:normal-case @max-[12rem]/frame:hidden">
                {props.sectionLabel}
              </span>
            }
          >
            {(wedding) => (
              <>
                <WeddingSwitcher
                  current={wedding()}
                  weddings={props.weddings}
                  onSelect={props.onWedding}
                  onAll={props.onAll}
                />
                <Show when={role()}>
                  {(known) => (
                    <span data-badge-tip class="hidden shrink-0 @2xl/frame:inline-flex">
                      <Tooltip text={ROLE_COPY[known()].badgeTitle}>
                        <Chip variant="outline" tone="accent">
                          {ROLE_COPY[known()].label}
                        </Chip>
                      </Tooltip>
                    </span>
                  )}
                </Show>
              </>
            )}
          </Show>
        </div>

        <div class="ml-auto flex shrink-0 items-center gap-2 @max-[20rem]/frame:gap-1">
          <button
            type="button"
            aria-label="Search and jump to"
            aria-keyshortcuts="Meta+K Control+K"
            onClick={() => props.onOpenPalette()}
            class={`${buttonClass({ variant: "bar", size: "sm" })} h-(--bar-button) w-(--bar-button) px-0 @2xl/frame:w-auto @2xl/frame:px-3 ${previewable() ? "@max-[20rem]/frame:hidden" : ""}`}
          >
            <Search aria-hidden="true" strokeWidth={1.75} class="size-4 shrink-0" />
            <span
              aria-hidden="true"
              class="font-body text-ui-xs tracking-ui-wider hidden @2xl/frame:inline"
            >
              ⌘K
            </span>
          </button>

          <Show when={previewable()}>
            {(wedding) => <PreviewInviteButton weddingId={wedding().id} />}
          </Show>

          <ProfileMenu
            session={props.session}
            onHelp={props.onHelp}
            onHelpNear={props.onHelpNear}
            unreadAnswers={props.unreadAnswers}
            onSecurity={props.onSecurity}
            onRemoveData={props.onRemoveData}
            onSignOut={props.onSignOut}
          />
        </div>
      </div>
    </header>
  );
}
