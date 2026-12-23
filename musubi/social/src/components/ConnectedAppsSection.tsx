import { describeAuthError, type OidcConnection } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { clsx } from "@shared/ui/lib/utils";
import { Button, buttonVariants } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, For, Show } from "solid-js";

import { PRODUCT_NAME } from "../lib/auth";
import { connectionsClient } from "../lib/authClients";
import { removalLink } from "../lib/connected-apps";
import { connectedApps } from "../lib/page-data";
import { safeAvatarUrl } from "../lib/utils";
import { AppRowsLoading } from "./AppRowsLoading";
import { EmptyNote } from "./EmptyNote";

/**
 * Settings → Connected apps. Lists the relying parties this account has
 * authorised through the OSN OIDC provider and lets the user revoke one. An
 * app two of its profiles use has a row for each, which names its profile.
 * Where an app sent its own screen for removing the person's data from it,
 * its row links there too ("Remove my data from Cire").
 *
 * This is the user-facing half of the `/oidc/connections` API and the control
 * GDPR Art. 7(3) requires — "revoking must be as easy as granting". It replaced
 * a hardcoded, non-functional Pulse/Zap list. Its lead paragraph is the
 * page's (`SettingsPage`), so its words show while this section's code loads.
 */
export function ConnectedAppsSection() {
  const { profiles } = useAuth();
  const connections = connectedApps.use(() => []);
  const list = () => {
    const state = connections.state;
    return state === "ready" || state === "refreshing" ? connections() : undefined;
  };
  const [revoking, setRevoking] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const keyOf = (app: OidcConnection) => `${app.clientId} ${app.profileId}`;
  const handleOf = (app: OidcConnection) => {
    const repeated = (list() ?? []).filter((other) => other.clientId === app.clientId).length > 1;
    return repeated
      ? profiles()?.find((profile) => profile.id === app.profileId)?.handle
      : undefined;
  };

  async function revoke(app: OidcConnection) {
    const key = keyOf(app);
    if (revoking() === key) return;
    setError(null);
    setRevoking(key);
    try {
      const shown = await connections.settled();
      if (!shown?.some((other) => keyOf(other) === key)) return;
      await connectionsClient.revoke({ clientId: app.clientId, profileId: app.profileId });
      await connectedApps.refresh();
    } catch (e) {
      setError(`Couldn't revoke this app. ${describeAuthError(e)}`);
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
                              {conn.clientName ?? "Unknown app"}
                            </p>
                            <p class="text-muted-foreground text-meta flex">
                              <span class="truncate">
                                Access: {scopesOf(conn.scope).join(", ") || "—"}
                              </span>
                              <Show when={handleOf(conn)}>
                                {(handle) => (
                                  <span class="max-w-full shrink-0 truncate whitespace-pre">
                                    {` · @${handle()}`}
                                  </span>
                                )}
                              </Show>
                            </p>
                          </div>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          class="h-7 shrink-0 max-md:h-10"
                          busy={revoking() === keyOf(conn)}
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
