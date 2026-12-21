import { AuthHeader } from "@osn/auth-ui/AuthHeader";
import { DialogActions } from "@osn/auth-ui/DialogActions";
import { describeAuthError, OrgClientError, type OrgPendingInvite } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { Button } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Dialog } from "@shared/ui/ui/dialog";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Skeleton } from "@shared/ui/ui/skeleton";
import { Textarea } from "@shared/ui/ui/textarea";
import { UsernameInput } from "@shared/ui/ui/username-input";
import { createSignal, For, Show } from "solid-js";

import { OrgAvatar } from "../components/Avatars";
import { EmptyNote } from "../components/EmptyNote";
import { ResponsiveDialogContent } from "../components/ResponsiveDialogContent";
import { SignedOutNote } from "../components/SignedOutNote";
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

/** The route's preload. */
export function preloadOrganisations(): void {
  myOrganisations.preload();
}

type InviteLine = { tone: "info" | "danger"; text: string };

const NO_LONGER_OPEN = "This invite is no longer open.";

function inviteSentence(invite: OrgPendingInvite): string {
  const org = `@${invite.organisation.handle}`;
  if (invite.kind === "ownership")
    return `@${invite.inviter.handle} offers you ownership of ${org}`;
  const role = invite.role === "admin" ? "an admin" : "a member";
  return `@${invite.inviter.handle} invited you to join ${org} as ${role}`;
}

function statusOf(error: unknown): number | undefined {
  return error instanceof OrgClientError ? error.status : undefined;
}

export function OrganisationsPage() {
  const { session } = useAuth();
  usePageTitle(() => "Organisations");

  const orgs = myOrganisations.use(() => []);

  const [showCreate, setShowCreate] = createSignal(false);
  const [creating, setCreating] = createSignal(false);
  const [handle, setHandle] = createSignal("");
  const [name, setName] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [failure, setFailure] = createSignal<string | null>(null);

  function openCreate() {
    setFailure(null);
    setShowCreate(true);
  }

  async function handleCreate(e: Event) {
    e.preventDefault();
    if (creating() || !handle() || !name()) return;
    setFailure(null);
    setCreating(true);
    try {
      const mark = scopeMark();
      const { organisation } = await orgClient.createOrg({
        handle: handle(),
        name: name(),
        description: description() || undefined,
      });
      toast.success(`Created ${name()}`);
      setShowCreate(false);
      setHandle("");
      setName("");
      setDescription("");
      myOrganisations.update(
        [],
        (value) => ({ ...value, organisations: [...value.organisations, organisation] }),
        mark,
      );
      myOrganisations.invalidate();
      suggestions.invalidate();
    } catch (err) {
      setFailure(`Couldn't create the organisation. ${describeAuthError(err, "details")}`);
    } finally {
      setCreating(false);
    }
  }

  const invites = () => orgs()?.invites ?? [];
  const [inviteLine, setInviteLine] = createSignal<InviteLine | null>(null);
  const actions = createRowActions();
  const answerKey = (invite: OrgPendingInvite, answer: "accept" | "decline") =>
    `${answer}:${invite.kind}:${invite.organisation.handle}`;
  const answering = (invite: OrgPendingInvite) =>
    actions.busy(answerKey(invite, "accept")) || actions.busy(answerKey(invite, "decline"));

  function answerInvite(invite: OrgPendingInvite, answer: "accept" | "decline") {
    if (answering(invite)) return;
    const orgHandle = invite.organisation.handle;
    const same = (other: OrgPendingInvite) =>
      other.kind === invite.kind && other.organisation.handle === orgHandle;
    setInviteLine(null);
    return actions.run(
      answerKey(invite, answer),
      orgs,
      (value) => value.invites.some(same),
      async (mark) => {
        const takeCardOff = () =>
          myOrganisations.update(
            [],
            (value) => ({ ...value, invites: value.invites.filter((other) => !same(other)) }),
            mark,
          );
        try {
          if (answer === "accept") {
            await orgClient.acceptInvite(orgHandle);
            toast.success(
              invite.kind === "ownership"
                ? `You now own ${invite.organisation.name}`
                : `Joined ${invite.organisation.name}`,
            );
            organisationDetail.invalidate(orgHandle);
            organisationMembers.invalidate(orgHandle);
            suggestions.invalidate();
          } else {
            await orgClient.declineInvite(orgHandle);
          }
          takeCardOff();
          if (answer === "accept") myOrganisations.invalidate();
        } catch (err) {
          if (statusOf(err) === 404) {
            takeCardOff();
            if (answer === "accept") setInviteLine({ tone: "info", text: NO_LONGER_OPEN });
            myOrganisations.invalidate();
            return;
          }
          const lead =
            answer === "decline"
              ? invite.kind === "ownership"
                ? `Couldn't decline the offer of @${orgHandle}.`
                : `Couldn't decline the invite to @${orgHandle}.`
              : invite.kind === "ownership"
                ? `Couldn't take ownership of @${orgHandle}.`
                : `Couldn't join @${orgHandle}.`;
          setInviteLine({ tone: "danger", text: `${lead} ${describeAuthError(err)}` });
        }
      },
    );
  }

  return (
    <main class="mx-auto w-full max-w-2xl px-4 py-6 md:px-8 md:py-8">
      <div class="mb-6 flex items-center justify-between">
        <div>
          <h1 class="text-foreground text-display font-medium">Organisations</h1>
          <p class="text-muted-foreground text-body mt-1">Groups and teams you belong to.</p>
        </div>
        <Show when={session()}>
          <Button size="sm" class="max-md:h-10" onClick={openCreate}>
            Create
          </Button>
        </Show>
      </div>

      <Show
        when={session()}
        fallback={<SignedOutNote>Sign in to view your organisations.</SignedOutNote>}
      >
        <div aria-busy={orgs.busy ? "true" : undefined}>
          <Show
            when={orgs()}
            fallback={
              <div class="flex flex-col gap-2">
                {Array.from({ length: orgs.rows }, () => (
                  <Skeleton standsFor="card" height={18.5} />
                ))}
              </div>
            }
          >
            <Show when={invites().length > 0 || inviteLine()}>
              <section aria-labelledby="organisation-invites" class="mb-8">
                <h2 id="organisation-invites" class="text-foreground text-title mb-3 font-medium">
                  Invites
                </h2>
                <Show when={inviteLine()}>
                  {(line) => (
                    <Show
                      when={line().tone === "info"}
                      fallback={
                        <Notice tone="danger" size="inline" alert class="mb-3">
                          {line().text}
                        </Notice>
                      }
                    >
                      <Notice tone="info" size="sm" alert class="mb-3">
                        {line().text}
                      </Notice>
                    </Show>
                  )}
                </Show>
                <ul class="flex flex-col gap-2">
                  <For each={invites()}>
                    {(invite) => (
                      <li>
                        <InviteCard
                          invite={invite}
                          accepting={actions.busy(answerKey(invite, "accept"))}
                          declining={actions.busy(answerKey(invite, "decline"))}
                          onAccept={() => void answerInvite(invite, "accept")}
                          onDecline={() => void answerInvite(invite, "decline")}
                        />
                      </li>
                    )}
                  </For>
                </ul>
              </section>
            </Show>
            <Show
              when={(orgs()?.organisations.length ?? 0) > 0}
              fallback={<EmptyNote>You're not part of any organisations yet.</EmptyNote>}
            >
              <div class="flex flex-col gap-2">
                <For each={orgs()?.organisations}>
                  {(org) => (
                    <a href={`/organisations/${org.handle}`} class="group rounded-card block">
                      <Card padding="sm" class="flex items-center gap-3">
                        <OrgAvatar org={org} class="size-10" decorative />
                        <div class="min-w-0 flex-1">
                          <p class="text-foreground text-title truncate font-medium">{org.name}</p>
                          <p class="text-muted-foreground text-meta truncate">@{org.handle}</p>
                        </div>
                        <Show when={org.description}>
                          <p class="text-muted-foreground text-meta hidden max-w-48 truncate md:block">
                            {org.description}
                          </p>
                        </Show>
                        <svg
                          class="text-subtle group-hover:text-foreground group-active:text-foreground transition-ui-colors h-5 w-5 shrink-0"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        >
                          <path d="m9 18 6-6-6-6" />
                        </svg>
                      </Card>
                    </a>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </div>
      </Show>

      <Dialog open={showCreate()} onOpenChange={setShowCreate}>
        <ResponsiveDialogContent>
          <AuthHeader host="dialog" title="Create organisation" />
          <form onSubmit={handleCreate}>
            <div class="flex flex-col gap-4 p-4">
              <Field
                labelTreatment="plain"
                label="Handle"
                hint="Lowercase letters, numbers, and underscores only."
              >
                {(field) => (
                  <UsernameInput
                    {...field}
                    placeholder="my_org"
                    autocomplete="off"
                    spellcheck="false"
                    value={handle()}
                    onInput={(value) => setHandle(value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                    required
                  />
                )}
              </Field>
              <Field labelTreatment="plain" label="Name">
                {(field) => (
                  <Input
                    {...field}
                    placeholder="My Organisation"
                    value={name()}
                    onInput={(e) => setName(e.currentTarget.value)}
                    required
                  />
                )}
              </Field>
              <Field labelTreatment="plain" label="Description">
                {(field) => (
                  <Textarea
                    {...field}
                    placeholder="What's this organisation about?"
                    value={description()}
                    onInput={(e) => setDescription(e.currentTarget.value)}
                    rows={2}
                  />
                )}
              </Field>
              <Show when={failure()}>
                {(line) => (
                  <Notice tone="danger" size="inline" alert>
                    {line()}
                  </Notice>
                )}
              </Show>
            </div>
            <DialogActions onCancel={() => setShowCreate(false)} cancelDisabled={creating()}>
              <Button
                type="submit"
                size="sm"
                class="max-md:h-10"
                busy={creating()}
                disabled={!creating() && (!handle() || !name())}
              >
                {creating() ? "Creating…" : "Create"}
              </Button>
            </DialogActions>
          </form>
        </ResponsiveDialogContent>
      </Dialog>
    </main>
  );
}

function InviteCard(props: {
  invite: OrgPendingInvite;
  accepting: boolean;
  declining: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const org = () => `@${props.invite.organisation.handle}`;
  const offer = () => props.invite.kind === "ownership";
  const acceptWord = () =>
    offer() ? (props.accepting ? "Accepting" : "Accept") : props.accepting ? "Joining" : "Join";
  return (
    <Card padding="sm" class="flex flex-col gap-3 md:flex-row md:items-center">
      <div class="flex min-w-0 flex-1 items-center gap-3">
        <OrgAvatar org={props.invite.organisation} class="size-10" decorative />
        <div class="min-w-0 flex-1">
          <p class="text-foreground text-title truncate font-medium">
            {props.invite.organisation.name}
          </p>
          <p class="text-muted-foreground text-body wrap-anywhere">
            {inviteSentence(props.invite)}
          </p>
        </div>
      </div>
      <div class="flex shrink-0 justify-end gap-1.5">
        <Button
          size="sm"
          class="h-7 max-md:h-10"
          aria-label={`${acceptWord()} ${org()}`}
          busy={props.accepting}
          disabled={!props.accepting && props.declining}
          onClick={() => props.onAccept()}
        >
          {props.accepting ? `${acceptWord()}…` : acceptWord()}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          class="h-7 max-md:h-10"
          aria-label={`${props.declining ? "Declining" : "Decline"} ${org()}`}
          busy={props.declining}
          disabled={!props.declining && props.accepting}
          onClick={() => props.onDecline()}
        >
          {props.declining ? "Declining…" : "Decline"}
        </Button>
      </div>
    </Card>
  );
}
