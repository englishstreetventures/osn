import { describeAuthError, type OidcConnection } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { clsx } from "@shared/ui/lib/utils";
import { Button, buttonVariants } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, For, Show } from "solid-js";

import { PRODUCT_NAME } from "../lib/auth";
import { connectionsClient } from "../lib/authClients";
import { isRepeated, removalLink } from "../lib/connected-apps";
import { connectedApps } from "../lib/page-data";
import { scopeName } from "../lib/scopes";
import { safeAvatarUrl } from "../lib/utils";
import { AppRowsLoading } from "./AppRowsLoading";
import { EmptyNote } from "./EmptyNote";

/**
 * Settings → Connected apps. Lists the relying parties this account has
 * authorised through the OSN OIDC provider and lets the user revoke one. An
 * app two of its profiles use has a row for each, which names its profile on a
 * line of its own under the app's name, and each Revoke is named by both.
 * Where an app sent its own screen for removing the person's data from it,
 * its row links there too ("Remove my data from Cire").
 *
 * This is the user-facing half of the `/oidc/connections` API and the control
 * GDPR Art. 7(3) requires — "revoking must be as easy as granting". It replaced
 * a hardcoded, non-functional Pulse/Zap list. Its lead paragraph is the
 * page's (`SettingsPage`), so its words show while this section's code loads.
 */
export function ConnectedAppsSection() {
  const { profiles, profilesError } = useAuth();
  const connections = connectedApps.use(() => []);
  const list = () => {
    const state = connections.state;
    return state === "ready" || state === "refreshing" ? connections() : undefined;
  };
  const [revoking, setRevoking] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const keyOf = (app: OidcConnection) => `${app.clientId} ${app.profileId}`;
  const appName = (app: OidcConnection) => app.clientName ?? "Unknown app";
  const sharesApp = (app: OidcConnection) => isRepeated(app, list() ?? []);
  const handleOf = (app: OidcConnection) => {
    const handle = profiles()?.find((profile) => profile.id === app.profileId)?.handle;
    return handle === undefined ? undefined : `@${handle}`;
  };
  const profilesLoading = () => profiles() === null && profilesError() === undefined;
  const whoseLine = (app: OidcConnection) =>
    handleOf(app) ?? (profilesLoading() ? "\u00a0" : "Another of your profiles");
  const fullName = (app: OidcConnection) =>
    sharesApp(app)
      ? `${appName(app)} for ${handleOf(app) ?? "another of your profiles"}`
      : appName(app);

  async function revoke(app: OidcConnection) {
    const key = keyOf(app);
    if (revoking() === key) return;
    const name = fullName(app);
    setError(null);
    setRevoking(key);
    try {
      const shown = await connections.settled();
      if (!shown?.some((other) => keyOf(other) === key)) return;
      await connectionsClient.revoke({ clientId: app.clientId, profileId: app.profileId });
      await connectedApps.refresh();
    } catch (e) {
      setError(`Couldn't revoke ${name}. ${describeAuthError(e)}`);
    } finally {
      setRevoking(null);
    }
  }

  const scopesOf = (scope: string) => scope.split(/\s+/).filter((s) => s.length > 0);

  return (
    <div class="flex flex-col gap-4">
      <Show when={error()}>
        <Notice tone="danger" size="inline" alert>
          {error()}
        </Notice>
      </Show>

      <div aria-busy={connections.busy ? "true" : undefined}>
        <Show when={connections.state === "errored"}>
          <Notice tone="danger" size="inline" alert>
            Couldn't load your connected apps. Reload and try again.
          </Notice>
        </Show>
        <Show when={connections.busy && list() === undefined && connections.state !== "errored"}>
          <AppRowsLoading />
        </Show>
        <Show when={list()}>
          {(apps) => (
            <Show
              when={apps().length > 0}
              fallback={
                <EmptyNote size="section">
                  You haven't connected any apps to your {PRODUCT_NAME} account yet.
                </EmptyNote>
              }
            >
              <div class="flex flex-col gap-2">
                <For each={apps()}>
                  {(conn) => (
                    <Card
                      radius="md"
                      padding="sm"
                      class="flex flex-col gap-3"
                      data-app={conn.clientId}
                    >
                      <div class="flex items-center justify-between gap-3">
                        <div class="flex min-w-0 items-center gap-3">
                          <Show when={safeAvatarUrl(conn.logoUrl)}>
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
                            <p class="text-foreground text-title truncate font-medium">
                              {appName(conn)}
                            </p>
                            <Show when={sharesApp(conn)}>
                              <p class="text-muted-foreground text-meta wrap-anywhere">
                                {whoseLine(conn)}
                              </p>
                            </Show>
                            <p class="text-muted-foreground text-meta truncate">
                              Access: {scopesOf(conn.scope).map(scopeName).join(", ") || "—"}
                            </p>
                          </div>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          class="h-7 shrink-0 max-md:h-10"
                          busy={revoking() === keyOf(conn)}
                          aria-label={
                            revoking() === keyOf(conn)
                              ? `Revoking ${fullName(conn)}…`
                              : `Revoke ${fullName(conn)}`
                          }
                          onClick={() => void revoke(conn)}
                        >
                          {revoking() === keyOf(conn) ? "Revoking…" : "Revoke"}
                        </Button>
                      </div>
                      <Show when={removalLink(conn)}>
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
                            <span class="truncate">Remove my data from {conn.clientName}</span>
                          </a>
                        )}
                      </Show>
                    </Card>
                  )}
                </For>
              </div>
            </Show>
          )}
        </Show>
      </div>
    </div>
  );
}
