import { describeAuthError, type OidcConnection } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { clsx } from "@shared/ui/lib/utils";
import { Button, buttonVariants } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Notice } from "@shared/ui/ui/notice";
import { createMemo, createSignal, flush, For, onCleanup, Show } from "solid-js";

import { PRODUCT_NAME } from "../lib/auth";
import { connectionsClient } from "../lib/authClients";
import { appGroupKey, groupApps, groupsAreNamed, removalLink } from "../lib/connected-apps";
import { connectedApps } from "../lib/page-data";
import { scopeName } from "../lib/scopes";
import { safeAvatarUrl } from "../lib/utils";
import { AppRowsLoading } from "./AppRowsLoading";
import { EmptyNote } from "./EmptyNote";
import { appGroupHeadingId, ProfileApps } from "./ProfileApps";

const keyOf = (app: OidcConnection) => `${app.clientId} ${app.profileId}`;
const revokeId = (app: OidcConnection) => `revoke-${app.clientId}-${app.profileId}`;
const appName = (app: OidcConnection) => app.clientName ?? "Unknown app";
const scopesOf = (scope: string) => scope.split(/\s+/).filter((s) => s.length > 0);

/**
 * Settings → Connected apps. Lists the relying parties this account has
 * authorised through the OSN OIDC provider and lets the user revoke one. An
 * account with several profiles sees each profile's apps under that profile's
 * heading, "No apps yet." under one with none, and each Revoke is named by
 * its app and its profile; an account with one sees its rows alone. Rows wait
 * for the list of profiles, or for its failure, so no row is drawn under no
 * one and then moved. Where an app sent its own screen for removing the
 * person's data from it, its row links there too ("Remove my data from Cire").
 *
 * A revoke takes the button that was pressed off the page with its row. When
 * the button still held focus, focus goes to the profile's heading, or to the
 * empty note when that was the last app, or else to the list itself. A revoke
 * that takes the headings away draws every row again, and a row that held
 * focus then gives it to its own new Revoke. Each revoke is busy on its own
 * row alone, so several can be out at once.
 *
 * This is the user-facing half of the `/oidc/connections` API and the control
 * GDPR Art. 7(3) requires — "revoking must be as easy as granting". It replaced
 * a hardcoded, non-functional Pulse/Zap list. Its lead paragraph is the
 * page's (`SettingsPage`), so its words show while this section's code loads.
 */
export function ConnectedAppsSection() {
  const { profiles, profilesError, mainProfileId } = useAuth();
  const connections = connectedApps.use(() => []);
  const failed = () => connections.state === "errored";
  const list = () => {
    const state = connections.state;
    return state === "ready" || state === "refreshing" ? connections() : undefined;
  };
  const profilesLoading = () => profiles() === null && profilesError() === undefined;
  const waiting = () => {
    const apps = list();
    return !failed() && (apps ? apps.length > 0 && profilesLoading() : connections.busy);
  };
  const groups = createMemo(() => groupApps(list() ?? [], profiles()));
  const named = createMemo(() => groupsAreNamed(groups()));
  const [revoking, setRevoking] = createSignal<ReadonlySet<string>>(new Set());
  const [error, setError] = createSignal<string | null>(null);
  let region: HTMLFieldSetElement | undefined;
  let emptyNote: HTMLDivElement | undefined;
  let focusLostWith: OidcConnection | null = null;

  const fullName = (app: OidcConnection) => {
    if (!named()) return appName(app);
    const handle = profiles()?.find((profile) => profile.id === app.profileId)?.handle;
    return `${appName(app)} for ${handle === undefined ? "another of your profiles" : `@${handle}`}`;
  };

  function keepFocus() {
    flush();
    const lost = focusLostWith;
    focusLostWith = null;
    if (lost === null) return;
    const redrawn = document.getElementById(revokeId(lost));
    const heading = document.getElementById(
      appGroupHeadingId(appGroupKey(lost.profileId, profiles())),
    );
    const note = emptyNote?.isConnected ? emptyNote : null;
    (redrawn ?? heading ?? note ?? region)?.focus();
  }

  async function revoke(app: OidcConnection) {
    const key = keyOf(app);
    if (revoking().has(key)) return;
    const name = fullName(app);
    focusLostWith = null;
    setError(null);
    setRevoking((out) => new Set(out).add(key));
    try {
      const shown = await connections.settled();
      if (!shown?.some((other) => keyOf(other) === key)) return;
      await connectionsClient.revoke({ clientId: app.clientId, profileId: app.profileId });
      await connectedApps.refresh();
    } catch (e) {
      setError(`Couldn't revoke ${name}. ${describeAuthError(e)}`);
    } finally {
      setRevoking((out) => new Set([...out].filter((other) => other !== key)));
      keepFocus();
    }
  }

  const rows = (apps: () => readonly OidcConnection[]) => (
    <div class="flex flex-col gap-2">
      <For each={apps()}>
        {(conn) => (
          <AppRow
            app={conn}
            name={fullName(conn)}
            busy={revoking().has(keyOf(conn))}
            onRevoke={() => void revoke(conn)}
            onFocusLost={() => {
              focusLostWith = conn;
            }}
          />
        )}
      </For>
    </div>
  );

  return (
    <div class="flex flex-col gap-4">
      <Show when={error()}>
        <Notice tone="danger" size="inline" alert>
          {error()}
        </Notice>
      </Show>

      <fieldset
        ref={region}
        aria-label="Connected apps"
        tabindex="-1"
        class="min-w-0 focus:outline-none"
        aria-busy={connections.busy || waiting() ? "true" : undefined}
      >
        <Show when={failed()}>
          <Notice tone="danger" size="inline" alert>
            Couldn't load your connected apps. Reload and try again.
          </Notice>
        </Show>
        <Show when={waiting()}>
          <AppRowsLoading />
        </Show>
        <Show when={list()?.length === 0}>
          <div ref={emptyNote} tabindex="-1" class="focus:outline-none">
            <EmptyNote size="section">
              You haven't connected any apps to your {PRODUCT_NAME} account yet.
            </EmptyNote>
          </div>
        </Show>
        <Show when={list()?.length && !waiting()}>
          <Show when={named()} fallback={rows(() => list() ?? [])}>
            <div class="flex flex-col gap-6">
              <For each={groups()} keyed={(group) => group.key}>
                {(group) => (
                  <ProfileApps
                    groupKey={group().key}
                    profile={group().profile}
                    isMain={group().profile !== null && group().key === mainProfileId()}
                    isListMissing={profiles() === null}
                  >
                    <Show
                      when={group().apps.length > 0}
                      fallback={<p class="text-muted-foreground text-body">No apps yet.</p>}
                    >
                      {rows(() => group().apps)}
                    </Show>
                  </ProfileApps>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </fieldset>
    </div>
  );
}

function AppRow(props: {
  app: OidcConnection;
  name: string;
  busy: boolean;
  onRevoke: () => void;
  onFocusLost: () => void;
}) {
  let button: HTMLButtonElement | undefined;
  onCleanup(() => {
    if (button && document.activeElement === button) props.onFocusLost();
  });
  return (
    <Card radius="md" padding="sm" class="flex flex-col gap-3" data-app={props.app.clientId}>
      <div class="flex items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-3">
          <Show when={safeAvatarUrl(props.app.logoUrl)}>
            {(url) => (
              <img
                src={url()}
                alt=""
                class="border-border h-8 w-8 shrink-0 rounded-lg border object-cover"
                referrerpolicy="no-referrer"
              />
            )}
          </Show>
          <div class="min-w-0">
            <p class="text-foreground text-title truncate font-medium">{appName(props.app)}</p>
            <p class="text-muted-foreground text-meta truncate">
              Access: {scopesOf(props.app.scope).map(scopeName).join(", ") || "—"}
            </p>
          </div>
        </div>
        <Button
          ref={button}
          id={revokeId(props.app)}
          variant="secondary"
          size="sm"
          class="h-7 shrink-0 max-md:h-10"
          busy={props.busy}
          aria-label={props.busy ? `Revoking ${props.name}…` : `Revoke ${props.name}`}
          onClick={() => props.onRevoke()}
        >
          {props.busy ? "Revoking…" : "Revoke"}
        </Button>
      </div>
      <Show when={removalLink(props.app)}>
        {(href) => (
          <a
            href={href()}
            target="_blank"
            rel="noopener noreferrer"
            class={clsx(
              buttonVariants({ variant: "secondary", size: "sm" }),
              "h-7 max-w-full self-start max-md:h-10",
            )}
          >
            <span class="truncate">Remove my data from {props.app.clientName}</span>
          </a>
        )}
      </Show>
    </Card>
  );
}
