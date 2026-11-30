import {
  describeAuthError,
  type OrganisationSearchResult,
  type ProfileSearchResult,
  type SearchConnectionState,
} from "@osn/client";
import { toast } from "@shared/toast";
import { clsx } from "@shared/ui/lib/utils";
import { Button } from "@shared/ui/ui/button";
import { Chip } from "@shared/ui/ui/chip";
import { Notice } from "@shared/ui/ui/notice";
import { A } from "@solidjs/router";
import { createSignal, Show } from "solid-js";

import { graphClient } from "../lib/api";
import { invalidatePages } from "../lib/page-cache";
import { PAGE_DATA } from "../lib/page-names";
import type { SearchController } from "../lib/search";
import { OrgAvatar, ProfileAvatar } from "./Avatars";

/**
 * Connect / accept actions shared by every search surface. Kept here rather
 * than in each surface so the rail dropdown and the `/search` page can never
 * drift on what a row does.
 *
 * A refusal is `failure()`: who the request was for, then the copy map's
 * sentence, never the error's own text. Each surface draws it as
 * `SearchFailure` above its results; each press clears it first, so a second
 * refusal is announced again. `dismiss()` takes it away, and a refusal that
 * answers after a dismiss says nothing: the rail's panel dismisses as it
 * closes, so a request pressed before it closed does not speak when it opens
 * again.
 */
export function useSearchActions(controller: SearchController) {
  const [pending, setPending] = createSignal<Set<string>>(new Set());
  const [failure, setFailure] = createSignal<string | null>(null);
  /** Counts dismisses; a refusal speaks only if none came since its press. */
  let dismissals = 0;

  /**
   * Runs `run` for `handle` unless one is already running for it, handing it
   * what says this press's refusal.
   */
  function withPending(
    handle: string,
    run: (refused: (lead: string, err: unknown) => void) => Promise<void>,
  ) {
    if (pending().has(handle)) return;
    setFailure(null);
    const pressedAt = dismissals;
    const refused = (lead: string, err: unknown) => {
      if (dismissals === pressedAt) setFailure(`${lead} ${describeAuthError(err)}`);
    };
    setPending((prev) => new Set(prev).add(handle));
    void run(refused).finally(() =>
      setPending((prev) => {
        const next = new Set(prev);
        next.delete(handle);
        return next;
      }),
    );
  }

  function connect(handle: string) {
    withPending(handle, async (refused) => {
      try {
        await graphClient.sendConnectionRequest(handle);
        controller.setConnectionStatus(handle, "pending_sent");
        toast.success(`Request sent to @${handle}`);
        // The pages these change, by name: the shell does not load their queries.
        invalidatePages(PAGE_DATA.sentRequests, PAGE_DATA.suggestions);
      } catch (err) {
        refused(`Couldn't send a request to @${handle}.`, err);
      }
    });
  }

  function accept(handle: string) {
    withPending(handle, async (refused) => {
      try {
        await graphClient.acceptConnection(handle);
        controller.setConnectionStatus(handle, "connected");
        toast.success(`You and @${handle} are connected`);
        invalidatePages(PAGE_DATA.pendingRequests, PAGE_DATA.connections, PAGE_DATA.suggestions);
      } catch (err) {
        refused(`Couldn't accept @${handle}'s request.`, err);
      }
    });
  }

  /** What Enter on an active row does: connect, or accept if they asked first. */
  function activate(person: ProfileSearchResult) {
    const status = controller.connectionStatus(person.handle, person.connectionStatus);
    if (status === "none") connect(person.handle);
    else if (status === "pending_received") accept(person.handle);
  }

  /** Takes the line away, and silences every refusal still out: the rail's panel does as it closes. */
  function dismiss() {
    dismissals += 1;
    setFailure(null);
  }

  return { pending, failure, dismiss, connect, accept, activate };
}

type SearchActions = ReturnType<typeof useSearchActions>;

/**
 * A refused connect or accept, as one line above a surface's results. `class`
 * lays out the line's own wrapper, never `Notice`, which owns its spacing.
 * The wrapper lets a long handle break anywhere, so the line stays inside the
 * rail's 215px panel at the longest handle osn-api accepts.
 */
export function SearchFailure(props: { actions: SearchActions; class?: string }) {
  return (
    <Show when={props.actions.failure()}>
      {(line) => (
        <div class={clsx("wrap-anywhere", props.class)}>
          <Notice tone="danger" size="inline" alert>
            {line()}
          </Notice>
        </div>
      )}
    </Show>
  );
}

/**
 * The label for a person row's affordance, given the caller's state with them.
 * While its request runs it names the wait.
 */
function actionLabel(status: SearchConnectionState, busy: boolean): string {
  if (busy) return status === "pending_received" ? "Accepting…" : "Sending…";
  switch (status) {
    case "connected":
      return "Connected";
    case "pending_sent":
      return "Requested";
    case "pending_received":
      return "Accept";
    default:
      return "Connect";
  }
}

/**
 * The right-hand affordance for a person row.
 *
 * `interactive: false` renders it as plain text rather than a `<Button>`. That
 * is not cosmetic — inside the rail's ARIA listbox the row *is* the activation
 * target, and a listbox option may not contain operable descendants (assistive
 * tech flattens an option to its accessible name, so a nested button is
 * announced as text and can't be triggered). The `/search` page is a plain
 * list, so it keeps real buttons.
 */
function PersonAction(props: {
  status: SearchConnectionState;
  busy: boolean;
  interactive?: boolean;
  onConnect: () => void;
  onAccept: () => void;
}) {
  const actionable = () => props.status === "none" || props.status === "pending_received";
  const label = () => actionLabel(props.status, props.busy);

  return (
    <Show
      when={props.interactive !== false && actionable()}
      fallback={
        <span
          class={clsx(
            "text-meta shrink-0",
            actionable() ? "text-foreground font-medium" : "text-muted-foreground",
          )}
        >
          {label()}
        </span>
      }
    >
      <Button
        size="sm"
        class="h-7 shrink-0 max-md:h-10"
        busy={props.busy}
        onClick={() => (props.status === "none" ? props.onConnect() : props.onAccept())}
      >
        {label()}
      </Button>
    </Show>
  );
}

export function PersonRow(props: {
  person: ProfileSearchResult;
  controller: SearchController;
  actions: SearchActions;
  /** See `PersonAction` — `false` inside an ARIA listbox option. */
  interactive?: boolean;
}) {
  const status = () =>
    props.controller.connectionStatus(props.person.handle, props.person.connectionStatus);

  return (
    <>
      <ProfileAvatar profile={props.person} class="size-8" decorative />
      <div class="min-w-0 flex-1">
        <p class="text-foreground text-title truncate font-medium">
          {props.person.displayName || `@${props.person.handle}`}
        </p>
        <Show when={props.person.displayName}>
          <p class="text-muted-foreground text-meta truncate">@{props.person.handle}</p>
        </Show>
      </div>
      <PersonAction
        status={status()}
        busy={props.actions.pending().has(props.person.handle)}
        interactive={props.interactive}
        onConnect={() => props.actions.connect(props.person.handle)}
        onAccept={() => props.actions.accept(props.person.handle)}
      />
    </>
  );
}

export function OrganisationRow(props: { organisation: OrganisationSearchResult }) {
  return (
    <>
      <OrgAvatar org={props.organisation} class="size-8" decorative />
      <div class="min-w-0 flex-1">
        <p class="text-foreground text-title truncate font-medium">{props.organisation.name}</p>
        <p class="text-muted-foreground text-meta truncate">@{props.organisation.handle}</p>
      </div>
      <Show when={props.organisation.isMember}>
        <Chip variant="outline" treatment="tag" class="shrink-0">
          Member
        </Chip>
      </Show>
    </>
  );
}

/**
 * Wraps an organisation row in the link to its detail page. Used by the
 * `/search` page; the rail dropdown can't use it, because a listbox option may
 * not contain a link (see `PersonAction`) and activates the row instead.
 */
export function OrganisationLink(props: {
  organisation: OrganisationSearchResult;
  class?: string;
}) {
  return (
    <A href={`/organisations/${props.organisation.handle}`} class={props.class}>
      <OrganisationRow organisation={props.organisation} />
    </A>
  );
}
