import { AuthHeader } from "@osn/auth-ui/AuthHeader";
import { DialogActions } from "@osn/auth-ui/DialogActions";
import { describeAuthError, OrgClientError, type OrgCaller, type OrgMember } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { Button } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Chip } from "@shared/ui/ui/chip";
import { Dialog, DialogDescription } from "@shared/ui/ui/dialog";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Skeleton } from "@shared/ui/ui/skeleton";
import { Textarea } from "@shared/ui/ui/textarea";
import { useParams, useNavigate, useSearchParams } from "@solidjs/router";
import { createEffect, createMemo, createResource, createSignal, For, on, Show } from "solid-js";

import { OrgAvatar, ProfileAvatar } from "../components/Avatars";
import { EmptyNote } from "../components/EmptyNote";
import { ResponsiveDialogContent } from "../components/ResponsiveDialogContent";
import { ResponsiveSkeleton } from "../components/ResponsiveSkeleton";
import { formatDay } from "../lib/account-deletion";
import { orgClient } from "../lib/api";
import { scopeMark } from "../lib/page-cache";
import {
  myOrganisations,
  organisationDetail,
  organisationMembers,
  suggestions,
} from "../lib/page-data";
import { usePageTitle } from "../lib/page-title";
import { createRowActions } from "../lib/row-actions";
import { getTokenClaims } from "../lib/utils";

/** A member's role as the roster shows it: a label set as written, so in sentence case. */
const ROLE_LABEL = {
  admin: "Admin",
  member: "Member",
} satisfies Record<OrgMember["role"], string>;

/**
 * Whether the reader may remove `member`, by the rules the routes apply: an
 * admin removes a plain member, the owner an admin too, and nobody their own
 * row (the owner cannot be removed; an admin may not remove an admin). An
 * unknown standing or reader offers nothing.
 */
function mayRemove(
  caller: OrgCaller | null | undefined,
  reader: string | null,
  member: OrgMember,
): boolean {
  if (!caller || caller.role !== "admin" || !reader) return false;
  if (member.handle === reader) return false;
  return member.role === "member" || caller.owner;
}

/** The HTTP status a failed request carried, when it got as far as a response. */
function statusOf(error: unknown): number | undefined {
  return error instanceof OrgClientError ? error.status : undefined;
}

/** A load that failed for a reason other than the ones the page names. */
function LoadFailure(props: { message: string }) {
  return (
    <Notice tone="danger" size="inline" alert>
      {props.message} Reload and try again.
    </Notice>
  );
}

/** The route's preload: the organisation and its roster. */
export function preloadOrganisation(handle: string): void {
  organisationDetail.preload(handle);
  organisationMembers.preload(handle);
}

export function OrgDetailPage() {
  const params = useParams<{ handle: string }>();
  const navigate = useNavigate();

  // Both through the page cache, by handle: an organisation shown again draws
  // at once and is read again behind it. The page stays mounted when only the
  // handle changes; each handle has its own entry, so a state or an error
  // never belongs to the organisation before.
  const handleArgs = (): [string] | undefined => (params.handle ? [params.handle] : undefined);
  const org = organisationDetail.use(handleArgs);
  const members = organisationMembers.use(handleArgs);

  // What shows is chosen by `state`: a failed read throws when read, so values
  // are read only once one has landed. A roster read by a non-member answers
  // 403: the organisation is public, its member list is not.
  const landed = (state: string) => state === "ready" || state === "refreshing";
  const detail = () => (landed(org.state) ? org() : undefined);
  const orgReady = () => detail()?.organisation;
  // The reader's own standing decides which actions show. Unknown (the read
  // has not landed, or failed) shows none; the server refuses the rest.
  const caller = () => detail()?.caller ?? null;
  const { session } = useAuth();
  const reader = createMemo(() => getTokenClaims(session()?.accessToken ?? null).handle);
  const memberRows = () => (landed(members.state) ? members()?.members : undefined);
  // The page's `h1`: the organisation's name, or the section's while it loads
  // or when it could not be loaded.
  usePageTitle(() => orgReady()?.name ?? "Organisations");

  const [showEdit, setShowEdit] = createSignal(false);
  // The organisation the form was filled from, so Save writes to it alone.
  const [editHandle, setEditHandle] = createSignal("");
  const [editName, setEditName] = createSignal("");
  const [editDesc, setEditDesc] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  // Each write's refusal is a line above the action it follows, the lead and
  // the copy map's sentence: Save's and Delete's in their dialogs, which stay
  // open; Decline's in its card; a removal's above the roster. Each press
  // clears its own line first, so a second refusal is announced again. A
  // refusal that answers once the page shows another organisation says
  // nothing there: its line would sit on a page it is not about.
  const [saveError, setSaveError] = createSignal<string | null>(null);
  const [deleteError, setDeleteError] = createSignal<string | null>(null);
  const [declineError, setDeclineError] = createSignal<string | null>(null);
  const [removeError, setRemoveError] = createSignal<string | null>(null);
  /** Whether the page still shows the organisation `handle`. */
  const stillOn = (handle: string) => params.handle === handle;

  function openEdit() {
    const o = orgReady();
    if (o) {
      setSaveError(null);
      setEditHandle(o.handle);
      setEditName(o.name);
      setEditDesc(o.description ?? "");
      setShowEdit(true);
    }
  }

  async function handleSave(e: Event) {
    e.preventDefault();
    if (saving() || !showEdit()) return;
    setSaveError(null);
    setSaving(true);
    const handle = editHandle();
    try {
      const mark = scopeMark();
      const { organisation } = await orgClient.updateOrg(handle, {
        name: editName(),
        description: editDesc() || undefined,
      });
      toast.success("Organisation updated");
      setShowEdit(false);
      organisationDetail.update([handle], (value) => ({ ...value, organisation }), mark);
      // The list shows the new name at once and reads itself again when next shown.
      myOrganisations.update(
        [],
        (value) => ({
          ...value,
          organisations: value.organisations.map((o) => (o.handle === handle ? organisation : o)),
        }),
        mark,
      );
      myOrganisations.invalidate();
    } catch (err) {
      if (stillOn(handle)) {
        setSaveError(`Couldn't save the organisation. ${describeAuthError(err, "details")}`);
      } else setShowEdit(false);
    } finally {
      setSaving(false);
    }
  }

  // Delete asks first, in the app's dialog: Cancel, then a red Delete. The
  // organisation is taken as the sheet opens, and a press on a sheet already
  // closing does nothing, so Delete acts only on what the owner confirmed.
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const [deleteHandle, setDeleteHandle] = createSignal("");
  const [deleting, setDeleting] = createSignal(false);

  function openDelete() {
    const o = orgReady();
    if (!o) return;
    setDeleteError(null);
    setDeleteHandle(o.handle);
    setConfirmDelete(true);
  }

  async function handleDelete() {
    if (deleting() || !confirmDelete()) return;
    setDeleteError(null);
    setDeleting(true);
    const handle = deleteHandle();
    try {
      const mark = scopeMark();
      await orgClient.deleteOrg(handle);
      setConfirmDelete(false);
      toast.success("Organisation deleted");
      navigate("/organisations");
      // Gone from the list at once; a link back to it is a first load, which
      // answers that it is not found.
      organisationDetail.drop(handle);
      organisationMembers.drop(handle);
      myOrganisations.update(
        [],
        (value) => ({
          ...value,
          organisations: value.organisations.filter((o) => o.handle !== handle),
        }),
        mark,
      );
      myOrganisations.invalidate();
      suggestions.invalidate();
    } catch (err) {
      if (stillOn(handle)) {
        setDeleteError(`Couldn't delete the organisation. ${describeAuthError(err)}`);
      } else setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  // `?decline=1`: the "you now own" email's link. The owner may hand back an
  // organisation that came to them by succession, within 30 days. The link
  // alone shows nothing: the card appears only when the server says this
  // caller may decline it now, so a link cannot tell a stranger they own it.
  const [search] = useSearchParams();
  const [declineStanding] = createResource(
    () => (search.decline === "1" ? params.handle : null),
    (handle) => orgClient.declineOwnershipStatus(handle),
  );
  // Read by state, not by calling the resource: a call in flight would raise
  // the nearest Suspense, and a call after a refusal would throw.
  const offerDecline = () => declineStanding.state === "ready" && !declineRefused();
  // The day the window ends on. A decline is refused from that instant, which
  // can fall early in the day, so the card offers it "before" the day.
  const declineUntil = () =>
    declineStanding.state === "ready"
      ? formatDay(Date.parse(declineStanding.latest.declineUntil) / 1_000)
      : "";
  const [declining, setDeclining] = createSignal(false);
  /** A press of Decline was refused: the card gives way to the closed line. */
  const [declineRefused, setDeclineRefused] = createSignal(false);
  // 403 or 409, read or pressed: the link is for someone else, or its 30 days
  // have passed. Either way the same line, in one look, and no card.
  const declineClosed = () => {
    if (declineRefused()) return true;
    if (declineStanding.state !== "errored") return false;
    const status = statusOf(declineStanding.error);
    return status === 403 || status === 409;
  };

  async function handleDecline() {
    if (declining()) return;
    setDeclineError(null);
    setDeclining(true);
    const handle = params.handle;
    try {
      const mark = scopeMark();
      const { outcome } = await orgClient.declineOwnership(handle);
      toast.success(outcome === "deleted" ? "Organisation deleted" : "Organisation passed on");
      navigate("/organisations");
      // Either way the person is no longer in it: gone from their list at once.
      organisationDetail.drop(handle);
      organisationMembers.drop(handle);
      myOrganisations.update(
        [],
        (value) => ({
          ...value,
          organisations: value.organisations.filter((o) => o.handle !== handle),
        }),
        mark,
      );
      myOrganisations.invalidate();
      suggestions.invalidate();
    } catch (err) {
      // 403: not the owner. 409: created here, or received over 30 days ago.
      const status = statusOf(err);
      if (status === 403 || status === 409) setDeclineRefused(true);
      else if (stillOn(handle)) {
        setDeclineError(`Couldn't decline the organisation. ${describeAuthError(err)}`);
      }
    } finally {
      setDeclining(false);
    }
  }

  const actions = createRowActions();

  // Remove asks first, in the app's dialog, as a friend's removal does: Cancel,
  // then a red Remove. What it removes is taken at the press, the organisation
  // with it, so the sheet names and acts on the row it opened from. It stays
  // set while the sheet closes, so the closing title keeps its words; whether
  // the sheet is open is its own signal.
  const [removeTarget, setRemoveTarget] = createSignal<{
    org: string;
    orgName: string;
    handle: string;
    name: string;
  } | null>(null);
  const [removeOpen, setRemoveOpen] = createSignal(false);

  function requestRemove(member: OrgMember) {
    const o = orgReady();
    if (!o) return;
    setRemoveTarget({
      org: o.handle,
      orgName: o.name,
      handle: member.handle,
      name: member.displayName || `@${member.handle}`,
    });
    setRemoveOpen(true);
  }

  function confirmRemove() {
    const target = removeTarget();
    if (!target || !removeOpen()) return;
    setRemoveOpen(false);
    setRemoveError(null);
    return removeMember(target.org, target.handle);
  }

  // The page stays mounted when only the handle changes (Back, Forward, a
  // link), so a dialog open on one organisation closes rather than act on the
  // next. A save or delete already running keeps its dialog: it has its handle.
  createEffect(
    on(
      () => params.handle,
      () => {
        setRemoveOpen(false);
        if (!deleting()) setConfirmDelete(false);
        if (!saving()) setShowEdit(false);
        setRemoveError(null);
        setDeclineError(null);
      },
      { defer: true },
    ),
  );

  function removeMember(handle: string, profileHandle: string) {
    return actions.run(
      `remove:${profileHandle}`,
      members,
      (roster) => roster.members.some((member) => member.handle === profileHandle),
      async (mark) => {
        try {
          await orgClient.removeMember(handle, profileHandle);
          toast.success(`Removed @${profileHandle}`);
          organisationMembers.update(
            [handle],
            (roster) => ({
              ...roster,
              members: roster.members.filter((member) => member.handle !== profileHandle),
            }),
            mark,
          );
          suggestions.invalidate();
        } catch (err) {
          if (stillOn(handle)) {
            setRemoveError(`Couldn't remove @${profileHandle}. ${describeAuthError(err)}`);
          }
        }
      },
    );
  }

  return (
    <main class="mx-auto w-full max-w-2xl px-4 py-6 md:px-8 md:py-8">
      <div aria-busy={org.busy || undefined}>
        <Show
          when={orgReady()}
          fallback={
            <Show
              when={org.state === "errored"}
              fallback={
                <div class="flex flex-col gap-3">
                  <Skeleton standsFor="line" width={48} height={8} />
                  <Skeleton standsFor="line" width={64} height={5} />
                </div>
              }
            >
              {/* No organisation to title the page: the section's own head. */}
              <h1 class="text-foreground text-display mb-6 font-medium">Organisations</h1>
              <Show
                when={statusOf(org.error) === 404}
                fallback={<LoadFailure message="This organisation could not be loaded." />}
              >
                <EmptyNote>Organisation not found.</EmptyNote>
              </Show>
            </Show>
          }
        >
          {(orgData) => (
            <>
              {/* Header */}
              <div class="mb-8 flex flex-wrap items-start justify-between gap-3">
                <div class="flex min-w-0 items-center gap-4">
                  <OrgAvatar org={orgData()} class="size-14" lazy={false} decorative />
                  {/* Its admins wrote the name, so it breaks anywhere. */}
                  <div class="min-w-0">
                    <h1 class="text-foreground text-display font-medium wrap-anywhere">
                      {orgData().name}
                    </h1>
                    <p class="text-muted-foreground text-body">@{orgData().handle}</p>
                    <Show when={orgData().description}>
                      <p class="text-muted-foreground text-body mt-1">{orgData().description}</p>
                    </Show>
                  </div>
                </div>
                {/* Edit is an admin's, Delete the owner's. They come with the
                    organisation's own read, so nothing moves when the roster
                    lands. */}
                <Show when={caller()?.role === "admin"}>
                  <div class="flex gap-1.5">
                    <Button variant="secondary" size="sm" class="max-md:h-10" onClick={openEdit}>
                      Edit
                    </Button>
                    <Show when={caller()?.owner}>
                      <Button
                        variant="ghostDanger"
                        size="sm"
                        class="max-md:h-10"
                        onClick={openDelete}
                      >
                        Delete
                      </Button>
                    </Show>
                  </div>
                </Show>
              </div>

              <Show when={declineClosed()}>
                <Notice tone="info" size="sm" class="mb-8" alert={declineRefused()}>
                  You can no longer decline this organisation here. If you own it, you can still
                  delete it.
                </Notice>
              </Show>
              <Show when={offerDecline()}>
                <Card padding="md" class="mb-8 flex flex-col gap-3">
                  <h2 class="text-foreground text-title font-medium">
                    This organisation passed to you
                  </h2>
                  <p class="text-muted-foreground text-body">
                    It is yours because its owner deleted their account, or the member before you
                    declined it. You can decline it before {declineUntil()}.
                  </p>
                  <p class="text-muted-foreground text-body">
                    If you decline, it passes to its next admin or member, or is deleted if there is
                    none, and you leave it.
                  </p>
                  <Show when={declineError()}>
                    {(line) => (
                      <Notice tone="danger" size="inline" alert>
                        {line()}
                      </Notice>
                    )}
                  </Show>
                  <Button
                    variant="secondary"
                    size="sm"
                    class="self-start max-md:h-10"
                    busy={declining()}
                    onClick={() => void handleDecline()}
                  >
                    {declining() ? "Declining…" : "Decline"}
                  </Button>
                </Card>
              </Show>

              {/* Members */}
              <div>
                <div class="mb-3 flex items-center justify-between">
                  <h2 class="text-foreground text-title font-medium">Members</h2>
                </div>
                <Show when={removeError()}>
                  {(line) => (
                    <Notice tone="danger" size="inline" alert class="mb-3">
                      {line()}
                    </Notice>
                  )}
                </Show>
                <Show
                  when={members.state !== "errored"}
                  fallback={
                    <Show
                      when={statusOf(members.error) === 403}
                      fallback={<LoadFailure message="Members could not be loaded." />}
                    >
                      <EmptyNote size="section">
                        Only members can see who belongs to this organisation.
                      </EmptyNote>
                    </Show>
                  }
                >
                  <div aria-busy={members.busy || undefined}>
                    <Show
                      when={memberRows()}
                      fallback={
                        // As many rows as the last roster landed, one when
                        // nothing is known. A row with Remove is 56px, and
                        // 60px below `md`, where the button takes the touch
                        // height; one without is 56px at both widths. Only an
                        // admin or the owner sees Remove, so their rows are
                        // drawn with it, and a member's without.
                        <div class="flex flex-col gap-1">
                          {Array.from({ length: members.rows }, () => (
                            <ResponsiveSkeleton
                              height={14}
                              phoneHeight={caller()?.role === "admin" ? 15 : 14}
                            />
                          ))}
                        </div>
                      }
                    >
                      <div class="flex flex-col gap-1">
                        <For each={memberRows()}>
                          {(member) => (
                            <div class="hover:bg-muted/50 active:bg-muted/50 transition-ui-colors flex items-center gap-3 rounded-lg px-3 py-2.5">
                              {/* Initials only: a roster row carries no picture. */}
                              <ProfileAvatar profile={member} class="size-8" decorative />
                              <div class="min-w-0 flex-1">
                                <p class="text-foreground text-title truncate font-medium">
                                  {member.displayName || `@${member.handle}`}
                                </p>
                                <Show when={member.displayName}>
                                  <p class="text-muted-foreground text-meta truncate">
                                    @{member.handle}
                                  </p>
                                </Show>
                              </div>
                              <Chip variant="outline" treatment="tag">
                                {ROLE_LABEL[member.role]}
                              </Chip>
                              <Show when={mayRemove(caller(), reader(), member)}>
                                <Button
                                  variant="ghostDanger"
                                  size="sm"
                                  class="h-7 max-md:h-10"
                                  aria-label={`${actions.busy(`remove:${member.handle}`) ? "Removing" : "Remove"} @${member.handle}`}
                                  busy={actions.busy(`remove:${member.handle}`)}
                                  onClick={() => requestRemove(member)}
                                >
                                  {actions.busy(`remove:${member.handle}`) ? "Removing…" : "Remove"}
                                </Button>
                              </Show>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                </Show>
              </div>
            </>
          )}
        </Show>
      </div>

      {/* Delete's confirmation: a confirmation dialog in the form dialog's
          shape, its commit red. Closed only by Cancel, the scrim, Escape or
          a drag down the sheet while nothing runs. */}
      <Dialog
        open={confirmDelete()}
        onOpenChange={(open) => {
          if (!open && !deleting()) setConfirmDelete(false);
        }}
      >
        <ResponsiveDialogContent dismissible={!deleting()}>
          <AuthHeader host="dialog" title="Delete this organisation?" />
          <div class="flex flex-col gap-3 p-4">
            <DialogDescription>This cannot be undone.</DialogDescription>
            <Show when={deleteError()}>
              {(line) => (
                <Notice tone="danger" size="inline" alert>
                  {line()}
                </Notice>
              )}
            </Show>
          </div>
          <DialogActions onCancel={() => setConfirmDelete(false)} cancelDisabled={deleting()}>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              class="max-md:h-10"
              busy={deleting()}
              onClick={() => void handleDelete()}
            >
              {deleting() ? "Deleting…" : "Delete"}
            </Button>
          </DialogActions>
        </ResponsiveDialogContent>
      </Dialog>

      {/* Remove's confirmation: the same shape, naming the member and the
          organisation as the press found them. Its Remove closes it, and the
          row's Remove shows the wait. */}
      <Dialog
        open={removeOpen()}
        onOpenChange={(open) => {
          if (!open) setRemoveOpen(false);
        }}
      >
        <ResponsiveDialogContent>
          <AuthHeader
            host="dialog"
            title={`Remove ${removeTarget()?.name ?? ""} from ${removeTarget()?.orgName ?? ""}?`}
          />
          <div class="p-4">
            <DialogDescription>
              They'll no longer be a member or see who belongs to it.
            </DialogDescription>
          </div>
          <DialogActions onCancel={() => setRemoveOpen(false)}>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              class="max-md:h-10"
              onClick={() => void confirmRemove()}
            >
              Remove
            </Button>
          </DialogActions>
        </ResponsiveDialogContent>
      </Dialog>

      {/* Edit dialog */}
      <Dialog open={showEdit()} onOpenChange={setShowEdit}>
        <ResponsiveDialogContent>
          <AuthHeader host="dialog" title="Edit organisation" />
          {/* The footer sits inside the form, so Enter in a field still submits. */}
          <form onSubmit={handleSave}>
            <div class="flex flex-col gap-4 p-4">
              <Field labelTreatment="plain" label="Name">
                {(field) => (
                  <Input
                    {...field}
                    value={editName()}
                    onInput={(e) => setEditName(e.currentTarget.value)}
                    required
                  />
                )}
              </Field>
              <Field labelTreatment="plain" label="Description">
                {(field) => (
                  <Textarea
                    {...field}
                    value={editDesc()}
                    onInput={(e) => setEditDesc(e.currentTarget.value)}
                    rows={2}
                  />
                )}
              </Field>
              {/* osn-api's refusal names no field, so the line sits above the
                  buttons it follows. */}
              <Show when={saveError()}>
                {(line) => (
                  <Notice tone="danger" size="inline" alert>
                    {line()}
                  </Notice>
                )}
              </Show>
            </div>
            <DialogActions onCancel={() => setShowEdit(false)} cancelDisabled={saving()}>
              <Button type="submit" size="sm" class="max-md:h-10" busy={saving()}>
                {saving() ? "Saving…" : "Save"}
              </Button>
            </DialogActions>
          </form>
        </ResponsiveDialogContent>
      </Dialog>
    </main>
  );
}
