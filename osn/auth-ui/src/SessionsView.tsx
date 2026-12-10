import { describeAuthError, type SessionsClient, type SessionSummary } from "@osn/client";
import { Button } from "@shared/ui/ui/button";
import { Chip } from "@shared/ui/ui/chip";
import { Dialog, DialogContent, DialogDescription } from "@shared/ui/ui/dialog";
import { Notice } from "@shared/ui/ui/notice";
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";

import { AuthHeader } from "./AuthHeader";
import { daysAgoAt } from "./dates";
import { LoadFailed } from "./LoadFailed";
import { RowPlaceholder } from "./RowPlaceholder";
import { ownRead, writeEnd, type SettingsRead, type WriteEnd } from "./settings-read";
import { SettingsRow } from "./SettingsRow";
import { stepAction, ViewStep } from "./ViewParts";

/**
 * Settings-panel surface for listing and signing out the caller's active
 * sessions.
 *
 * Design notes
 * ------------
 * - Never displays IP hashes or full session hashes. The revocation
 *   handle shown to users is the coarse UA label (e.g. "Firefox on
 *   macOS") plus when it signed in and was last used; the real `id` (16 hex
 *   chars) is carried in the DELETE URL only.
 * - Each date is in days with the time while the days name one day ("Signed
 *   in 3 days ago at 9:12 AM", "Last used today at 3:04 PM"), the days alone
 *   from a week back, and "Never used" for a device with no use.
 * - This device's rows come first, tagged "This device", with no Sign out
 *   (the owner's D20 A): a person would sign themselves out mid-settings, and
 *   the app's own Sign out does that. The tag is osn-api's `isCurrent`, which
 *   marks the device and grants nothing. When it marks no row (a cookie
 *   osn-api no longer ties to this device), this device's row carries a Sign
 *   out like any other, and pressing it ends this page's session through
 *   `onSignedOutHere`.
 * - "Sign out everywhere else" revokes every other session in one call,
 *   after a confirm sheet (the owner's D16 B), so a person can react to a lost
 *   phone without finding it in the list. One device's Sign out asks nothing:
 *   that device can sign in again.
 * - A row's Sign out sends the handle it was drawn with, at once, even while
 *   the list is read again: a session's id changes each time its device
 *   renews, and osn-api finds a device by a handle it has since moved on from.
 *   Signing out a device already gone does nothing.
 * - Neither call runs a step-up, so each tells the read so
 *   (`steppedUp: false`): no factor's "Last used" moved.
 */

export interface SessionsViewProps {
  client: SessionsClient;
  /**
   * The list, read by the host (Musubi's page cache), which may draw it from
   * memory and read it again behind it. Read once, when the view mounts.
   * Omitted, the view reads it itself.
   */
  read?: SettingsRead<SessionSummary[]>;
  /**
   * Called when a row's Sign out ended this page's own session: osn-api
   * answered that the device signed out was this one, and has cleared its
   * cookie. The host signs the page out.
   */
  onSignedOutHere?: () => void;
}

const deviceName = (s: SessionSummary) => s.uaLabel ?? "Unknown device";

function dateLines(s: SessionSummary): readonly [string] | readonly [string, string] {
  const used = s.lastUsedAt === null ? "Never used" : `Last used ${daysAgoAt(s.lastUsedAt)}`;
  return typeof s.signedInAt === "number" ? [`Signed in ${daysAgoAt(s.signedInAt)}`, used] : [used];
}

function currentFirst(rows: readonly SessionSummary[]): SessionSummary[] {
  return [...rows.filter((s) => s.isCurrent), ...rows.filter((s) => !s.isCurrent)];
}

export function SessionsView(props: SessionsViewProps) {
  const sessions = props.read ?? ownRead(async () => (await props.client.list()).sessions);
  const list = createMemo(() => {
    const rows = sessions.value();
    return rows === undefined ? undefined : currentFirst(rows);
  });
  const ids = createMemo(() => list()?.map((row) => row.id) ?? []);
  const placeholderKinds = () => sessions.rowKinds?.();
  const rowById = (id: string) => list()?.find((row) => row.id === id);

  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [asking, setAsking] = createSignal(false);
  const locked = () => busy() !== null || asking();
  const sheetLineId = createUniqueId();
  const [heading, setHeading] = createSignal<HTMLHeadingElement>();
  let everywhereElse: HTMLButtonElement | undefined;
  function onCloseAutoFocus(event: Event) {
    if (event.defaultPrevented || !everywhereElse?.isConnected) return;
    event.preventDefault();
    everywhereElse.focus();
  }
  const focusHooks = { onCloseAutoFocus };

  async function run<R>(
    what: string,
    request: () => Promise<R>,
    end: (held: SessionSummary[] | undefined) => WriteEnd<SessionSummary[]>,
  ): Promise<R | undefined> {
    setBusy(what);
    setError(null);
    const finish = sessions.write({ steppedUp: false });
    try {
      const answer = await request();
      finish(end(sessions.value()));
      return answer;
    } catch (e) {
      finish(writeEnd(e));
      setError(describeAuthError(e));
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  async function signOutDevice(s: SessionSummary) {
    if (locked()) return;
    const answer = await run(
      s.id,
      () => props.client.revoke({ id: s.id }),
      (held) =>
        held?.some((row) => row.id === s.id)
          ? { outcome: (rows) => rows.filter((row) => row.id !== s.id) }
          : "unknown",
    );
    if (!answer) return;
    heading()?.focus();
    if (answer.revokedSelf) props.onSignedOutHere?.();
  }

  async function signOutEverywhereElse() {
    if (busy() !== null) return;
    await run(
      "others",
      () => props.client.revokeAllOther(),
      (held) =>
        held?.some((row) => row.isCurrent)
          ? { outcome: (rows) => rows.filter((row) => row.isCurrent) }
          : "unknown",
    );
    setAsking(false);
  }

  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2
          ref={setHeading}
          tabindex="-1"
          class="text-ui-ink text-ui-md font-ui-title focus:outline-none"
        >
          Active sessions
        </h2>
        <Button
          ref={(el) => (everywhereElse = el)}
          variant="outline"
          class="max-md:h-10"
          onClick={() => {
            setError(null);
            setAsking(true);
          }}
          disabled={locked()}
        >
          Sign out everywhere else
        </Button>
      </div>
      <Show when={error()}>
        {(msg) => (
          <Notice tone="danger" size="inline" alert>
            {msg()}
          </Notice>
        )}
      </Show>
      <div aria-busy={sessions.state() === "pending" ? "true" : undefined}>
        <Show when={sessions.state() === "pending"}>
          <div class="flex flex-col gap-2">
            <For each={Array.from({ length: Math.max(1, sessions.rows?.() ?? 1) })} keyed={false}>
              {(_, i) => (
                <RowPlaceholder
                  tagged={placeholderKinds()?.[i] === "current" || (!placeholderKinds() && i === 0)}
                />
              )}
            </For>
          </div>
        </Show>
        <Show when={sessions.failure()}>
          {(failure) => (
            <LoadFailed
              lead="Your sessions didn't load."
              error={failure().error}
              onRetry={sessions.retry}
            />
          )}
        </Show>
        <Show when={list() !== undefined}>
          <ul class="flex flex-col gap-2">
            <For each={ids()}>
              {(id) => (
                <Show when={rowById(id)}>
                  {(s) => (
                    <li>
                      <SettingsRow
                        name={deviceName(s())}
                        meta={dateLines(s())}
                        actions={
                          <Show
                            when={!s().isCurrent}
                            fallback={
                              <Chip variant="outline" treatment="tag">
                                This device
                              </Chip>
                            }
                          >
                            <Button
                              variant="outline"
                              size="sm"
                              class="max-md:h-10"
                              onClick={() => void signOutDevice(s())}
                              busy={busy() === s().id}
                              disabled={busy() !== s().id && locked()}
                              aria-label={`Sign out ${deviceName(s())}`}
                            >
                              {busy() === s().id ? "Signing out…" : "Sign out"}
                            </Button>
                          </Show>
                        }
                      />
                    </li>
                  )}
                </Show>
              )}
            </For>
          </ul>
        </Show>
      </div>
      <Dialog
        open={asking()}
        onOpenChange={(open) => {
          if (!open && busy() === null) setAsking(false);
        }}
      >
        <DialogContent
          presentation="sheet"
          class="md:max-w-sm"
          dismissible={busy() === null}
          {...focusHooks}
        >
          <AuthHeader host="dialog" title="Sign out every other device?" />
          <ViewStep
            host="dialog"
            onCancel={() => setAsking(false)}
            cancelDisabled={busy() !== null}
            cancelDescribedBy={sheetLineId}
            action={
              <Button
                {...stepAction("dialog")}
                variant="destructive"
                busy={busy() === "others"}
                onClick={() => void signOutEverywhereElse()}
              >
                {busy() === "others" ? "Signing out…" : "Sign out everywhere else"}
              </Button>
            }
          >
            <DialogDescription id={sheetLineId}>
              Every other phone, computer and browser signed in to your account is signed out, and
              has to sign in again. This device stays signed in.
            </DialogDescription>
          </ViewStep>
        </DialogContent>
      </Dialog>
    </div>
  );
}
