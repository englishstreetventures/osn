import { AuthHeader } from "@osn/auth-ui/AuthHeader";
import { DialogActions } from "@osn/auth-ui/DialogActions";
import { describeAuthError, OrgClientError, type OrgCaller, type OrgMember } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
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
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";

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
import { createRead } from "../lib/read";
import { createRowActions } from "../lib/row-actions";
import { getTokenClaims } from "../lib/utils";

const ROLE_LABEL = {
  admin: "Admin",
  member: "Member",
} satisfies Record<OrgMember["role"], string>;

function mayRemove(
  caller: OrgCaller | null | undefined,
  reader: string | null,
  member: OrgMember,
): boolean {
  if (!caller || caller.role !== "admin" || !reader) return false;
  if (member.handle === reader) return false;
  return member.role === "member" || caller.owner;
}

type OrgDetail = Awaited<ReturnType<typeof orgClient.getOrg>>;

function withoutOfferTo(value: OrgDetail, inviteeHandle: string): OrgDetail {
  if (value.offer?.invitee.handle !== inviteeHandle) return value;
  const { organisation, caller } = value;
  return { organisation, caller };
}

function statusOf(error: unknown): number | undefined {
  return error instanceof OrgClientError ? error.status : undefined;
}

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

  const handleArgs = (): [string] | undefined => (params.handle ? [params.handle] : undefined);
  const org = organisationDetail.use(handleArgs);
  const members = organisationMembers.use(handleArgs);

  const landed = (state: string) => state === "ready" || state === "refreshing";
  const detail = () => (landed(org.state) ? org() : undefined);
  const orgReady = () => detail()?.organisation;
  const caller = () => detail()?.caller ?? null;
  const { session } = useAuth();
  const reader = createMemo(() => getTokenClaims(session()?.accessToken ?? null).handle);
  const owner = () => caller()?.owner === true;
  const standingOffer = () => detail()?.offer;
  const mayHandOver = (member: OrgMember) =>
    owner() && !standingOffer() && member.handle !== reader();
  const memberRows = () => (landed(members.state) ? members()?.members : undefined);
  const placeholderPhoneHeight = (row: number) => {
    if (owner()) {
      if (row === 0) return 14;
      return standingOffer() ? 15 : 26;
    }
    return caller()?.role === "admin" ? 15 : 14;
  };
  usePageTitle(() => orgReady()?.name ?? "Organisations");

  const [showEdit, setShowEdit] = createSignal(false);
  const [editHandle, setEditHandle] = createSignal("");
  const [editName, setEditName] = createSignal("");
  const [editDesc, setEditDesc] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [saveError, setSaveError] = createSignal<string | null>(null);
  const [deleteError, setDeleteError] = createSignal<string | null>(null);
  const [declineError, setDeclineError] = createSignal<string | null>(null);
  const [removeError, setRemoveError] = createSignal<string | null>(null);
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

  const [search] = useSearchParams();
  const declineStanding = createRead(
    () => (search.decline === "1" ? params.handle : null),
    (handle) => orgClient.declineOwnershipStatus(handle),
  );
  const offerDecline = () => declineStanding.state() === "ready" && !declineRefused();
  const declineUntil = () =>
    declineStanding.state() === "ready"
      ? formatDay(isoToEpochMilliseconds(declineStanding()!.declineUntil) / 1_000)
      : "";
  const [declining, setDeclining] = createSignal(false);
  const [declineRefused, setDeclineRefused] = createSignal(false);
  const declineClosed = () => {
    if (declineRefused()) return true;
    if (declineStanding.state() !== "errored") return false;
    const status = statusOf(declineStanding.error());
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

  createEffect(
    () => params.handle,
    () => {
      setRemoveOpen(false);
      if (!deleting()) setConfirmDelete(false);
      if (!saving()) setShowEdit(false);
      if (!leaving()) setLeaveOpen(false);
      if (!offering()) setHandOverOpen(false);
      setRemoveError(null);
      setDeclineError(null);
      setWithdrawError(null);
    },
    { defer: true },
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
          organisationDetail.update(
            [handle],
            (value) => withoutOfferTo(value, profileHandle),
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

  const [leaveTarget, setLeaveTarget] = createSignal<{ handle: string; name: string } | null>(null);
  const [leaveOpen, setLeaveOpen] = createSignal(false);
  const [leaving, setLeaving] = createSignal(false);
  const [leaveError, setLeaveError] = createSignal<string | null>(null);

  function openLeave() {
    const o = orgReady();
    if (!o) return;
    setLeaveError(null);
    setLeaveTarget({ handle: o.handle, name: o.name });
    setLeaveOpen(true);
  }

  async function handleLeave() {
    const target = leaveTarget();
    if (leaving() || !leaveOpen() || !target) return;
    setLeaveError(null);
    setLeaving(true);
    const { handle } = target;
    try {
      const mark = scopeMark();
      await orgClient.leave(handle);
      setLeaveOpen(false);
      toast.success(`Left ${target.name}`);
      navigate("/organisations");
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
        setLeaveError(`Couldn't leave @${handle}. ${describeAuthError(err)}`);
      } else setLeaveOpen(false);
    } finally {
      setLeaving(false);
    }
  }

  const [handOverTarget, setHandOverTarget] = createSignal<{
    org: string;
    handle: string;
  } | null>(null);
  const [handOverOpen, setHandOverOpen] = createSignal(false);
  const [offering, setOffering] = createSignal(false);
  const [offerError, setOfferError] = createSignal<string | null>(null);

  function requestHandOver(member: OrgMember) {
    const o = orgReady();
    if (!o) return;
    setOfferError(null);
    setHandOverTarget({ org: o.handle, handle: member.handle });
    setHandOverOpen(true);
  }

  async function handleOffer() {
    const target = handOverTarget();
    if (offering() || !handOverOpen() || !target) return;
    setOfferError(null);
    setOffering(true);
    try {
      const mark = scopeMark();
      const { offer } = await orgClient.offerOwnership(target.org, target.handle);
      organisationDetail.update([target.org], (value) => ({ ...value, offer }), mark);
      setHandOverOpen(false);
      toast.success(`Offer sent to @${target.handle}`);
    } catch (err) {
      if (stillOn(target.org)) {
        setOfferError(`Couldn't send the offer to @${target.handle}. ${describeAuthError(err)}`);
        const status = statusOf(err);
        if (status === 404) organisationMembers.invalidate(target.org);
        if (status === 403 || status === 409) organisationDetail.invalidate(target.org);
      } else setHandOverOpen(false);
    } finally {
      setOffering(false);
    }
  }

  const [withdrawing, setWithdrawing] = createSignal(false);
  const [withdrawError, setWithdrawError] = createSignal<string | null>(null);

  async function handleWithdraw(orgHandle: string, inviteeHandle: string) {
    if (withdrawing()) return;
    setWithdrawError(null);
    setWithdrawing(true);
    try {
      const mark = scopeMark();
      await orgClient.withdrawInvite(orgHandle, inviteeHandle);
      toast.success(`Withdrew the offer to @${inviteeHandle}`);
      organisationDetail.update([orgHandle], (value) => withoutOfferTo(value, inviteeHandle), mark);
    } catch (err) {
      if (!stillOn(orgHandle)) return;
      if (statusOf(err) === 404) {
        organisationDetail.invalidate(orgHandle);
        organisationMembers.invalidate(orgHandle);
        return;
      }
      setWithdrawError(
        `Couldn't withdraw the offer to @${inviteeHandle}. ${describeAuthError(err)}`,
      );
    } finally {
      setWithdrawing(false);
    }
  }

  return (
    <main class="mx-auto w-full max-w-2xl px-4 py-6 md:px-8 md:py-8">
      <div aria-busy={org.busy ? "true" : undefined}>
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
              <div class="mb-8 flex flex-wrap items-start justify-between gap-3">
                <div class="flex min-w-0 items-center gap-4">
                  <OrgAvatar org={orgData()} class="size-14" lazy={false} decorative />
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
                <Show when={caller()}>
                  <div class="flex gap-1.5">
                    <Show when={caller()?.role === "admin"}>
                      <Button variant="secondary" size="sm" class="max-md:h-10" onClick={openEdit}>
                        Edit
                      </Button>
                    </Show>
                    <Show
                      when={owner()}
                      fallback={
                        <Button
                          variant="ghostDanger"
                          size="sm"
                          class="max-md:h-10"
                          onClick={openLeave}
                        >
                          Leave
                        </Button>
                      }
                    >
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
              <Show when={standingOffer()}>
                {(offer) => (
                  <Card padding="md" class="mb-8 flex flex-col gap-3">
                    <h2 class="text-foreground text-title font-medium wrap-anywhere">
                      Offer sent to @{offer().invitee.handle}
                    </h2>
                    <p class="text-muted-foreground text-body">
                      They become owner if they accept by{" "}
                      {formatDay(isoToEpochMilliseconds(offer().expiresAt) / 1_000)}. You stay an
                      admin.
                    </p>
                    <Show when={withdrawError()}>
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
                      busy={withdrawing()}
                      onClick={() => void handleWithdraw(orgData().handle, offer().invitee.handle)}
                    >
                      {withdrawing() ? "Withdrawing…" : "Withdraw offer"}
                    </Button>
                  </Card>
                )}
              </Show>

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
                  <div aria-busy={members.busy ? "true" : undefined}>
                    <Show
                      when={memberRows()}
                      fallback={
                        <div class="flex flex-col gap-1">
                          {Array.from({ length: members.rows }, (_, row) => (
                            <ResponsiveSkeleton
                              height={14}
                              phoneHeight={placeholderPhoneHeight(row)}
                            />
                          ))}
                        </div>
                      }
                    >
                      <div class="flex flex-col gap-1">
                        <For each={memberRows()}>
                          {(member) => (
                            <div
                              class={[
                                "hover:bg-muted/50 active:bg-muted/50 transition-ui-colors flex items-center gap-3 rounded-lg px-3 py-2.5",
                                { "max-md:flex-wrap max-md:gap-y-2": mayHandOver(member) },
                              ]}
                            >
                              <div
                                class={[
                                  "flex min-w-0 flex-1 items-center gap-3",
                                  { "max-md:basis-full": mayHandOver(member) },
                                ]}
                              >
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
                              </div>
                              <Show when={mayHandOver(member)}>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  class="h-7 max-md:ml-auto max-md:h-10"
                                  aria-label={`Hand over to @${member.handle}`}
                                  onClick={() => requestHandOver(member)}
                                >
                                  Hand over
                                </Button>
                              </Show>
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

      <Dialog
        open={confirmDelete()}
        onOpenChange={(open) => {
          if (!open && !deleting()) setConfirmDelete(false);
        }}
        dismissible={!deleting()}
      >
        <ResponsiveDialogContent>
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

      <Dialog
        open={leaveOpen()}
        onOpenChange={(open) => {
          if (!open && !leaving()) setLeaveOpen(false);
        }}
        dismissible={!leaving()}
      >
        <ResponsiveDialogContent>
          <AuthHeader host="dialog" title={`Leave ${leaveTarget()?.name ?? ""}?`} />
          <div class="flex flex-col gap-3 p-4">
            <DialogDescription>An admin will need to invite you again.</DialogDescription>
            <Show when={leaveError()}>
              {(line) => (
                <Notice tone="danger" size="inline" alert>
                  {line()}
                </Notice>
              )}
            </Show>
          </div>
          <DialogActions onCancel={() => setLeaveOpen(false)} cancelDisabled={leaving()}>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              class="max-md:h-10"
              busy={leaving()}
              onClick={() => void handleLeave()}
            >
              {leaving() ? "Leaving…" : "Leave"}
            </Button>
          </DialogActions>
        </ResponsiveDialogContent>
      </Dialog>

      <Dialog
        open={handOverOpen()}
        onOpenChange={(open) => {
          if (!open && !offering()) setHandOverOpen(false);
        }}
        dismissible={!offering()}
      >
        <ResponsiveDialogContent>
          <AuthHeader
            host="dialog"
            title={`Offer @${handOverTarget()?.org ?? ""} to @${handOverTarget()?.handle ?? ""}?`}
          />
          <div class="flex flex-col gap-3 p-4">
            <DialogDescription>
              They become owner when they accept. You stay an admin.
            </DialogDescription>
            <Show when={offerError()}>
              {(line) => (
                <Notice tone="danger" size="inline" alert>
                  {line()}
                </Notice>
              )}
            </Show>
          </div>
          <DialogActions onCancel={() => setHandOverOpen(false)} cancelDisabled={offering()}>
            <Button
              type="button"
              size="sm"
              class="max-md:h-10"
              busy={offering()}
              onClick={() => void handleOffer()}
            >
              {offering() ? "Sending…" : "Send offer"}
            </Button>
          </DialogActions>
        </ResponsiveDialogContent>
      </Dialog>

      <Dialog open={showEdit()} onOpenChange={setShowEdit}>
        <ResponsiveDialogContent>
          <AuthHeader host="dialog" title="Edit organisation" />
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
