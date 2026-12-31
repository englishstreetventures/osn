import { avatarTriggerClass } from "@cire/ui/avatar-trigger-class";
import AvatarDot from "@cire/ui/help/avatar-dot";
import { accountMenuName } from "@cire/ui/lib/support-requests";
import PersonAvatar from "@cire/ui/person-avatar";
import Wordmark from "@cire/ui/wordmark";
import type { RpSession } from "@shared/rp-auth";
import { createSignal, lazy, Loading, onSettled, Show } from "solid-js";

import { accountName } from "../lib/account-name";
import ViewTabs, { type VendorView } from "./ViewTabs";

const ProfileMenu = lazy(() => import("./ProfileMenu"));

/**
 * The portal's only chrome.
 *
 * It replaces two stacked bands — an Astro masthead carrying a "Vendor Portal"
 * eyebrow above a `Your business` display heading, and a row of four bare
 * text buttons under it — with one sticky row. The masthead said nothing a
 * signed-in vendor needed twice, and cost the whole first screen to say it.
 *
 * The design law it enforces: **the container is continuous; only its contents
 * change.** Nothing below this bar is chrome, so the first thing under it is
 * always the thing the vendor came for.
 *
 * Reading left to right it answers two questions in order: whose product
 * (wordmark), and which of the two views am I in (tabs). Account housekeeping
 * sits at the far end, in a menu, away from the work. The wordmark doubles as
 * the way back to the listings view, which is why its accessible name says so —
 * a logo that navigates and doesn't announce it is a trap for anyone not
 * looking at it.
 *
 * Sticky rather than fixed so it participates in flow and the page below needs
 * no compensating top padding. `overflow-x: clip` (not `hidden`) on the
 * document is load-bearing for that: `hidden` would make the document a scroll
 * container and strand the bar mid-page.
 */
export default function TopBar(props: {
  session: RpSession | null | undefined;
  /** The open view, or `null` on the Help page. */
  view: VendorView | null;
  /** Opens Help. Absent while Help is closed. */
  onHelp?: (() => void) | undefined;
  /** The Help row is under the pointer, or highlighted: a press may follow. */
  onHelpNear?: () => void;
  /** How many answers to the vendor's requests wait unread. */
  unreadAnswers?: number;
  onView: (next: VendorView) => void;
  onHome: () => void;
  onSignOut: () => void;
}) {
  onSettled(() => {
    document.getElementById("boot-chrome")?.remove();
  });

  const [wantMenu, setWantMenu] = createSignal(false);
  const [autoOpen, setAutoOpen] = createSignal(false);

  onSettled(() => {
    const warm = () => void import("./ProfileMenu");
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(warm, { timeout: 3000 });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(warm, 1500);
    return () => clearTimeout(id);
  });

  const unread = () => (props.onHelp ? (props.unreadAnswers ?? 0) : 0);

  const AccountPlaceholder = () => (
    <button
      type="button"
      aria-label={accountMenuName(unread())}
      aria-haspopup="menu"
      class={`${avatarTriggerClass} relative`}
      onPointerEnter={() => setWantMenu(true)}
      onFocus={() => setWantMenu(true)}
      onClick={() => {
        setAutoOpen(true);
        setWantMenu(true);
      }}
    >
      <PersonAvatar
        fallback="initial"
        name={accountName(props.session)}
        url={props.session?.avatarUrl}
        class="size-full"
      />
      <AvatarDot count={unread()} />
    </button>
  );

  return (
    <header class="border-border bg-bg/95 sticky top-0 z-30 border-b backdrop-blur-md">
      <div class="page-frame flex h-14 items-center gap-2 @2xl/frame:h-16">
        <Wordmark label="Cire — your listings" onClick={() => props.onHome()} />

        <span aria-hidden="true" class="bg-border hidden h-5 w-px shrink-0 @md/frame:block" />

        <ViewTabs value={props.view} onChange={props.onView} />

        <div class="ml-auto flex shrink-0 items-center gap-2">
          <Show when={wantMenu()} fallback={<AccountPlaceholder />}>
            <Loading fallback={<AccountPlaceholder />}>
              <ProfileMenu
                session={props.session}
                onHelp={props.onHelp}
                onHelpNear={props.onHelpNear}
                unreadAnswers={props.unreadAnswers}
                onSignOut={props.onSignOut}
                autoOpen={autoOpen()}
              />
            </Loading>
          </Show>
        </div>
      </div>
    </header>
  );
}
