import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Avatar, AvatarFallback } from "@shared/ui/ui/avatar";
import { Button } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { createSignal, For, Show } from "solid-js";

import {
  addCloseFriend,
  listCloseFriendCandidates,
  listCloseFriends,
  removeCloseFriend,
  type CandidateEntry,
  type CloseFriendEntry,
} from "../lib/closeFriends";
import { createRead } from "../lib/read";

export function CloseFriendsPage() {
  const { session } = useAuth();
  const viewer = () => session()?.osnProfileId;

  const closeFriendsRead = createRead(viewer, () => listCloseFriends());
  const candidatesRead = createRead(viewer, () => listCloseFriendCandidates());
  const closeFriends = (): CloseFriendEntry[] => closeFriendsRead() ?? [];
  const candidates = (): CandidateEntry[] | null => {
    const read = candidatesRead();
    return read === undefined ? [] : read;
  };

  const [busy, setBusy] = createSignal<string | null>(null);

  const closeFriendIds = () => new Set(closeFriends().map((c) => c.profileId));
  const eligible = () => (candidates() ?? []).filter((c) => !closeFriendIds().has(c.profileId));

  async function add(candidate: CandidateEntry) {
    setBusy(candidate.profileId);
    try {
      const res = await addCloseFriend(candidate.profileId);
      if (!res.ok) {
        toast.error(
          res.error === "not_a_connection"
            ? "You can only add connections as close friends"
            : "Could not add close friend",
        );
        return;
      }
      toast.success(`Added @${candidate.handle} to close friends`);
      void closeFriendsRead.reread();
      void candidatesRead.reread();
    } finally {
      setBusy(null);
    }
  }

  async function remove(entry: CloseFriendEntry) {
    setBusy(entry.profileId);
    try {
      const res = await removeCloseFriend(entry.profileId);
      if (!res.ok) {
        toast.error("Could not remove close friend");
        return;
      }
      toast.success(
        entry.handle ? `Removed @${entry.handle} from close friends` : "Removed close friend",
      );
      void closeFriendsRead.reread();
    } finally {
      setBusy(null);
    }
  }

  return (
    <main class="mx-auto max-w-3xl px-6 py-6">
      <h1 class="text-foreground mb-2 text-2xl font-bold">Close friends</h1>
      <p class="text-muted-foreground mb-6 text-sm">
        Pulse uses your close-friends list to surface their events higher in your feed and to make
        them quick to invite when you're hosting. This list is Pulse-only — other OSN apps don't see
        it.
      </p>

      <Show
        when={session()}
        fallback={<p class="text-muted-foreground text-sm">Sign in to manage close friends.</p>}
      >
        <Card padding="sm" class="mb-6 flex flex-col gap-2">
          <h2 class="text-base font-semibold">Your close friends</h2>
          <Show
            when={closeFriends().length > 0}
            fallback={
              <p class="text-muted-foreground text-sm">
                No close friends yet. Add some from your connections below.
              </p>
            }
          >
            <ul class="flex flex-col gap-1">
              <For each={closeFriends()}>
                {(entry) => (
                  <li class="hover:bg-muted/50 flex items-center gap-3 rounded-lg px-2 py-2 transition-colors">
                    <Avatar class="h-9 w-9">
                      <AvatarFallback>
                        {(entry.handle ?? "?").slice(0, 2).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div class="min-w-0 flex-1">
                      <p class="text-foreground text-sm font-medium">
                        {entry.displayName || (entry.handle ? `@${entry.handle}` : entry.profileId)}
                      </p>
                      <Show when={entry.displayName && entry.handle}>
                        <p class="text-muted-foreground text-xs">@{entry.handle}</p>
                      </Show>
                    </div>
                    <Button
                      variant="ghostDanger"
                      size="sm"
                      class="h-7"
                      disabled={busy() === entry.profileId}
                      onClick={() => {
                        void remove(entry);
                      }}
                    >
                      Remove
                    </Button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Card>

        <Card padding="sm" class="flex flex-col gap-2">
          <h2 class="text-base font-semibold">Add from your connections</h2>
          <Show
            when={candidates() !== null}
            fallback={
              <p class="text-muted-foreground text-sm">
                Couldn't load your connections just now. Try again in a moment.
              </p>
            }
          >
            <Show
              when={eligible().length > 0}
              fallback={
                <p class="text-muted-foreground text-sm">
                  You've added all your connections, or you don't have any yet.
                </p>
              }
            >
              <ul class="flex flex-col gap-1">
                <For each={eligible()}>
                  {(candidate) => (
                    <li class="hover:bg-muted/50 flex items-center gap-3 rounded-lg px-2 py-2 transition-colors">
                      <Avatar class="h-9 w-9">
                        <AvatarFallback>
                          {candidate.handle.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div class="min-w-0 flex-1">
                        <p class="text-foreground text-sm font-medium">
                          {candidate.displayName || `@${candidate.handle}`}
                        </p>
                        <Show when={candidate.displayName}>
                          <p class="text-muted-foreground text-xs">@{candidate.handle}</p>
                        </Show>
                      </div>
                      <Button
                        size="sm"
                        class="h-7"
                        disabled={busy() === candidate.profileId}
                        onClick={() => {
                          void add(candidate);
                        }}
                      >
                        Add
                      </Button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </Show>
        </Card>
      </Show>
    </main>
  );
}

export default CloseFriendsPage;
