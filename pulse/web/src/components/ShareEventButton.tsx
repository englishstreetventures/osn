import { toast } from "@shared/toast";
import { Button } from "@shared/ui/ui/button";
import { CopyGlyph } from "@shared/ui/ui/copy-glyph";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogClose,
} from "@shared/ui/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@shared/ui/ui/popover";
import type { JSX } from "@solidjs/web";
import { createSignal, For, Show } from "solid-js";

import { recordShareInvoked } from "../lib/rsvps";
import { withShareSource, type ShareSource } from "../lib/shareSource";
import { createIsMobile } from "../lib/useIsMobile";

interface Destination {
  id: ShareSource;
  label: string;
  glyph?: () => JSX.Element;
  handle: (url: string, title: string) => Promise<boolean>;
}

const openIntent = (intentUrl: string) => {
  if (typeof window !== "undefined") {
    window.open(intentUrl, "_blank", "noopener,noreferrer");
  }
};

const copyToClipboard = async (text: string): Promise<boolean> => {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  return false;
};

const DESTINATIONS: Destination[] = [
  {
    id: "whatsapp",
    label: "WhatsApp",
    handle: async (url, title) => {
      openIntent(`https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`);
      return true;
    },
  },
  {
    id: "x",
    label: "X / Twitter",
    handle: async (url, title) => {
      openIntent(
        `https://twitter.com/intent/tweet?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title)}`,
      );
      return true;
    },
  },
  {
    id: "facebook",
    label: "Facebook",
    handle: async (url) => {
      openIntent(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`);
      return true;
    },
  },
  {
    id: "instagram",
    label: "Instagram",
    handle: async (url) => {
      const ok = await copyToClipboard(url);
      if (ok) toast.success("Link copied — paste into Instagram");
      return ok;
    },
  },
  {
    id: "tiktok",
    label: "TikTok",
    handle: async (url) => {
      const ok = await copyToClipboard(url);
      if (ok) toast.success("Link copied — paste into TikTok");
      return ok;
    },
  },
  {
    id: "copy_link",
    label: "Copy link",
    glyph: () => <CopyGlyph />,
    handle: async (url) => {
      const ok = await copyToClipboard(url);
      if (ok) toast.success("Link copied");
      return ok;
    },
  },
  {
    id: "other",
    label: "More…",
    handle: async (url, title) => {
      const nav = typeof navigator !== "undefined" ? navigator : null;
      if (nav?.share) {
        try {
          await nav.share({ url, title });
          return true;
        } catch {}
      }
      const ok = await copyToClipboard(url);
      if (ok) toast.success("Link copied");
      return ok;
    },
  },
];

interface ShareEventButtonProps {
  eventId: string;
  eventTitle: string;
}

/**
 * Share button for the event detail surface. On desktop renders a
 * Popover anchored to the trigger; on mobile renders a Dialog that
 * mimics the OS share sheet. The two layouts share a single grid of
 * destination buttons.
 *
 * URL handling: builds the canonical event URL from
 * `window.location.origin + /events/<id>` (NOT `window.location.href`)
 * so any `?source=` already on the inbound URL is dropped — re-shares
 * always carry the new sharer's chosen source, never the previous
 * sharer's. Each destination injects the source via `withShareSource`
 * before handing the URL to the platform intent.
 */
export function ShareEventButton(props: ShareEventButtonProps) {
  const isMobile = createIsMobile();
  const [open, setOpen] = createSignal(false);

  const baseUrl = () => {
    const path = `/events/${encodeURIComponent(props.eventId)}`;
    if (typeof window === "undefined") return path;
    return `${window.location.origin}${path}`;
  };

  async function pick(dest: Destination) {
    const sourcedUrl = withShareSource(baseUrl(), dest.id);
    const ok = await dest.handle(sourcedUrl, props.eventTitle);
    if (ok) {
      void recordShareInvoked(props.eventId, dest.id);
    }
    setOpen(false);
  }

  const grid = (
    <div class="grid grid-cols-2 gap-2 p-2">
      <For each={DESTINATIONS}>
        {(dest) => (
          <button
            type="button"
            onClick={() => {
              void pick(dest);
            }}
            class="border-border/60 bg-card hover:bg-accent text-foreground flex items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-[color,background-color,border-color] duration-(--ui-dur-fast) ease-(--ui-ease-out)"
          >
            {dest.glyph?.()}
            {dest.label}
          </button>
        )}
      </For>
    </div>
  );

  return (
    <>
      <Show
        when={isMobile()}
        fallback={
          <Popover open={open()} onOpenChange={setOpen}>
            <PopoverTrigger
              aria-label="Share event"
              render={(attrs) => <Button {...attrs} variant="secondary" size="sm" />}
            >
              Share
            </PopoverTrigger>
            <PopoverContent padding="none" class="w-72">
              {grid}
            </PopoverContent>
          </Popover>
        }
      >
        <Button
          variant="secondary"
          size="sm"
          aria-label="Share event"
          onClick={() => setOpen(true)}
        >
          Share
        </Button>
        <Dialog
          open={open()}
          onOpenChange={(o) => {
            if (!o) setOpen(false);
          }}
        >
          <DialogContent presentation="sheet">
            <DialogHeader>
              <DialogTitle>Share event</DialogTitle>
              <DialogClose aria-label="Close" treatment="glyph">
                ×
              </DialogClose>
            </DialogHeader>
            {grid}
          </DialogContent>
        </Dialog>
      </Show>
    </>
  );
}
