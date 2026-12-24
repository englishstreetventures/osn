import { Modal } from "@shared/ui/ui/modal";
import { ModalClose, ModalHeader, ModalTitle } from "@shared/ui/ui/modal-parts";
import { Tabs, TabsList, TabsTrigger } from "@shared/ui/ui/tabs";
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";

import { createRead } from "../lib/read";
import { fetchRsvpsByStatus, type Rsvp, type RsvpStatus } from "../lib/rsvps";
import { RsvpAvatar } from "./RsvpAvatar";

interface Event {
  id: string;
  guestListVisibility: "public" | "connections" | "private";
  allowInterested: boolean;
  joinPolicy: "open" | "guest_list";
  createdByProfileId: string;
}

type Tab = "going" | "maybe" | "not_going" | "invited";

/**
 * Full RSVP list with tabs for Going / Maybe / Not going / Invited.
 *
 * When `guestListVisibility === "private"` and the viewer isn't the
 * organiser, the modal shows a lock state explaining why the list is
 * hidden. The server-side filter would return an empty list anyway,
 * but a dedicated copy gives better UX than a blank modal.
 */
export function RsvpModal(props: {
  open: boolean;
  event: Event;
  currentProfileId?: string | null;
  onClose: () => void;
}) {
  const titleId = createUniqueId();
  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      labelledBy={titleId}
      surface="surface"
      frame
      class="max-h-[85dvh] max-w-lg"
    >
      <ModalHeader>
        <ModalTitle id={titleId}>Guest list</ModalTitle>
        <ModalClose aria-label="Close" autofocus>
          ×
        </ModalClose>
      </ModalHeader>
      <GuestList
        event={props.event}
        currentProfileId={props.currentProfileId}
        labelledBy={titleId}
      />
    </Modal>
  );
}

function GuestList(props: { event: Event; currentProfileId?: string | null; labelledBy: string }) {
  const [tab, setTab] = createSignal<Tab>("going");
  const source = createMemo(() => ({
    eventId: props.event.id,
    profileId: props.currentProfileId ?? null,
    tab: tab(),
  }));
  const rsvps = createRead(source, ({ eventId, tab: selectedTab }) =>
    fetchRsvpsByStatus(eventId, selectedTab as RsvpStatus),
  );

  const list = () => {
    if (rsvps.loading()) return "loading";
    return (rsvps()?.length ?? 0) === 0 ? "empty" : "shown";
  };

  const isOrganiser = () => props.currentProfileId === props.event.createdByProfileId;
  const locked = () => props.event.guestListVisibility === "private" && !isOrganiser();

  const tabs: { id: Tab; label: string; show: () => boolean }[] = [
    { id: "going", label: "Going", show: () => true },
    { id: "maybe", label: "Maybe", show: () => props.event.allowInterested },
    { id: "not_going", label: "Not going", show: () => true },
    { id: "invited", label: "Invited", show: () => props.event.joinPolicy === "guest_list" },
  ];

  return (
    <>
      <div class="border-border overflow-x-auto border-b p-2">
        <Tabs value={tab()} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList aria-labelledby={props.labelledBy}>
            <For each={tabs.filter((t) => t.show())}>
              {(t) => (
                <TabsTrigger value={t.id} size="sm">
                  {t.label}
                </TabsTrigger>
              )}
            </For>
          </TabsList>
        </Tabs>
      </div>

      <div class="flex-1 overflow-y-auto p-4">
        <Show
          when={!locked()}
          fallback={
            <div class="py-8 text-center">
              <p class="text-muted-foreground text-sm">This event's guest list is private.</p>
              <p class="text-muted-foreground mt-1 text-xs">
                Only the organiser can see who's attending.
              </p>
            </div>
          }
        >
          <Show when={list() === "loading"}>
            <p class="text-muted-foreground py-4 text-center text-sm">Loading…</p>
          </Show>
          <Show when={list() === "empty"}>
            <p class="text-muted-foreground py-4 text-center text-sm">No one here yet.</p>
          </Show>
          <Show when={list() === "shown"}>
            <ul class="flex flex-col gap-2">
              <For each={rsvps() ?? []}>
                {(rsvp: Rsvp) => (
                  <li class="flex items-center gap-3">
                    <RsvpAvatar rsvp={rsvp} />
                    <div class="min-w-0 flex-1">
                      <p class="text-foreground truncate text-sm font-medium">
                        {rsvp.profile?.displayName ?? `@${rsvp.profile?.handle ?? "unknown"}`}
                      </p>
                      <Show when={rsvp.profile?.handle && rsvp.profile?.displayName}>
                        <p class="text-muted-foreground text-xs">@{rsvp.profile!.handle}</p>
                      </Show>
                    </div>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Show>
      </div>
    </>
  );
}
