import { GUEST_EMAIL_CONSENT, parseGuestEmail } from "@cire/guest-email";
import Button, { proseLinkClass } from "@cire/ui/button";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createEffect, createSignal, createUniqueId, Show } from "solid-js";

import { moveFocus, pressedByPointer } from "./quiet-focus";
import type { FamilyMember, MemberMail } from "./types";
import { readMail } from "./utils";

/**
 * "Wedding emails": the chosen member gives, corrects or removes their own
 * address, in the household panel (`LoginSection`) under "Answering as".
 *
 * One seat only — the member the household says is at the keyboard — never
 * another member's, and never a plus-one's, who is never a chosen member.
 * Saving needs the consent box, whose words and version come from
 * `@cire/guest-email`; the API refuses a version that is not the one shown.
 * Removing deletes the address; removing one the hosts added also stops
 * wedding email to it until this seat gives it again, and the note after the
 * removal says which happened. After the RSVP deadline the box takes no new or
 * changed address (the API refuses it too, 403 `rsvp_closed`): a stored address
 * shows with its Remove button alone, and the status region says why there is
 * no form. A removal made then leaves one form, holding the removed address,
 * which the guest can put back: the API takes that save alone, since a removal
 * would otherwise be final for anyone holding the household code.
 *
 * With no address stored the box is a form, and shows the address in its place
 * as soon as one is.
 *
 * The box says only what is so wherever the address is read. While emails to
 * it are stopped it says that and offers "Start emails again": the same save,
 * of the same address, with the consent box ticked afresh, before the deadline
 * and after it. When someone else in the household made the stop, the save
 * does not undo it, and the note says who can.
 *
 * An unsubscribe, from the link in an email, takes the address off the seat:
 * the form says so, and what adding it again does. No save lifts one. An
 * unsubscribed address that is given again offers the same button, and the note
 * says an email asking to confirm it comes when the API says one does. After the
 * deadline that form still stands, since the API takes the address back; it
 * refuses any other, and the box says why.
 *
 * While the member's musubi account is linked, the box says the emails go to
 * that account; it knows no more than the API tells the household, which is
 * neither the account's address nor whether its emails are stopped. A stop or
 * an unsubscribe made in another household is not told either, so a plain
 * address is said to be for the emails, never that they will come. The note
 * after a save says an email comes only when the API says one does.
 *
 * Purely additive, like the account-link box: a failure says so in the box and
 * never touches the invite around it. Its buttons are named for the address
 * and never contain "Save", so they never collide with the RSVP sheet's.
 *
 * While the address is not one or the consent box is unticked, the save button
 * stays focusable with `aria-disabled` and a reason naming what blocks it, so
 * a keyboard or screen-reader user can reach and read why. One status region
 * is mounted for the box's whole life, so the note a removal sets in it is
 * announced.
 */
interface GuestEmailBoxProps {
  /** cire-api origin (the same value the rest of the invite fetches from). */
  apiUrl: string;
  /** The household member this session chose. */
  member: FamilyMember;
  /** Their stored address, and where their wedding emails go. */
  mail: MemberMail;
  /** The address, or where its emails go, changed on the server: store it on the page. */
  onChange: (mail: MemberMail) => void;
  /** The server holds no member, or another one: ask "Who are you?" again. */
  onMemberRequired: () => void;
  /**
   * The wedding's RSVP deadline has passed: the box takes no new or changed
   * address, and a stored one can only be removed. Read live, so a deadline
   * that passes under a guest who is typing closes the form.
   */
  closed?: boolean;
  /**
   * Placement and corner from the panel that hosts it. The box owns only its
   * own surface; its corner depends on whether that panel is itself a card.
   */
  class?: string;
}

const INVALID_ADDRESS = "That doesn’t look like one email address. Please check it.";
const REMOVED_HOSTS_NOTE =
  "Removed. Your hosts won’t email that address about the wedding unless you add it again.";
const REMOVED_HOSTS_NOTE_CLOSED = "Removed. Your hosts won’t email that address about the wedding.";
const CLOSED_NOTE = "RSVPs have closed, so we can’t take a new email address.";
const CLOSED_TOO_NOTE = "RSVPs have closed, so we can’t take a different one.";
const REMOVED_OWN_NOTE = "Removed. We’ve deleted that address from your invitation.";
const SAVED_NOTE = "Saved.";
const COMING_NOTE = "Saved. You should get an email in the next 10 minutes.";
const STARTED_NOTE = "Saved. You’ve asked for wedding emails to this address again.";
const ASKED_NOTE = "Saved. We’ll ask you by email to confirm this address, once a day at most.";
const UNSUBSCRIBED_AWAY =
  "These emails were stopped from a link in one, so we deleted your address. If you want them again, add it here. You’ll then need to confirm it by email.";
const TAKES_BACK_ONLY = "RSVPs have closed, so we can only take back the address you had.";
const STILL_STOPPED_NOTE =
  "These emails are still stopped. Someone else on your invitation stopped them. They can start them again under their own name";
const TO_ACCOUNT =
  "While your Musubi account is linked, any wedding emails go to its email address.";

function savedNote(delivery: MemberMail["delivery"], coming: boolean, restart: boolean): string {
  if (delivery === "account") return SAVED_NOTE;
  if (delivery === "unsubscribed") return coming ? ASKED_NOTE : SAVED_NOTE;
  if (coming) return COMING_NOTE;
  return restart ? STARTED_NOTE : SAVED_NOTE;
}

function blockedReason(
  address: "empty" | "invalid" | "valid",
  consented: boolean,
  toDo = "To save",
): string | null {
  const fix =
    address === "empty"
      ? "enter your email address"
      : address === "invalid"
        ? "check your email address"
        : null;
  if (fix === null) return consented ? null : `${toDo}, tick the box above.`;
  return consented ? `${toDo}, ${fix}.` : `${toDo}, ${fix} and tick the box above.`;
}

function aboutStored({ email, delivery }: MemberMail, closed: boolean): string {
  if (delivery === "account") {
    return `${TO_ACCOUNT} We use this one only if we have none for that account.`;
  }
  if (delivery === "stopped") return "Wedding emails to it are stopped.";
  if (delivery === "unsubscribed") {
    return "It was unsubscribed from these emails, so it gets none until you confirm it by email.";
  }
  if (email?.source === "guest") return "It is for your hosts’ emails about the wedding.";
  return closed
    ? "Remove it to stop wedding emails to it."
    : "Change it if it’s wrong, or remove it to stop wedding emails to it.";
}

async function refusalOf(
  res: Response,
): Promise<"member" | "closed" | "invalid" | "outdated" | "other"> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (res.status === 409) return "member";
  if (body?.error === "rsvp_closed") return "closed";
  if (body?.error === "invalid_email") return "invalid";
  if (body?.error === "email_consent_outdated") return "outdated";
  return "other";
}

export function GuestEmailBox(props: GuestEmailBoxProps) {
  const headingId = createUniqueId();
  const inputId = createUniqueId();
  const invalidId = createUniqueId();
  const reasonId = createUniqueId();
  const errorId = createUniqueId();
  const [form, setForm] = createSignal<"address" | "restart" | null>(null);
  const [draft, setDraft] = createSignal("");
  const [consent, setConsent] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [note, setNote] = createSignal("");
  const [serverClosed, setServerClosed] = createSignal(false);
  const [removedAddress, setRemovedAddress] = createSignal<string | null>(null);
  const isClosed = () => props.closed === true || serverClosed();
  const restarting = () => form() === "restart";
  const unsubscribedAway = () =>
    props.mail.delivery === "unsubscribed" && props.mail.email === null;
  const formStands = () =>
    !isClosed() || restarting() || removedAddress() !== null || unsubscribedAway();
  const stored = () =>
    restarting() || (form() === "address" && !isClosed()) ? null : props.mail.email;
  const status = () =>
    note() !== ""
      ? isClosed()
        ? `${note()} ${CLOSED_TOO_NOTE}`
        : note()
      : isClosed()
        ? CLOSED_NOTE
        : "";

  const [touched, setTouched] = createSignal(false);

  const address = (): "empty" | "invalid" | "valid" =>
    draft().trim() === "" ? "empty" : parseGuestEmail(draft()) === null ? "invalid" : "valid";
  const blocked = () =>
    blockedReason(address(), consent(), restarting() ? "To start them" : undefined);
  const showInvalid = () => touched() && address() === "invalid";
  const refused = () => error() === INVALID_ADDRESS;
  const describedBy = () =>
    [showInvalid() ? invalidId : undefined, refused() ? errorId : undefined]
      .filter(Boolean)
      .join(" ") || undefined;
  let section: HTMLElement | undefined;
  let heading: HTMLHeadingElement | undefined;
  let input: HTMLInputElement | undefined;
  const focusAfterRender = (target: () => HTMLElement | undefined, quiet = false) =>
    queueMicrotask(() => moveFocus(target(), quiet));

  createEffect(isClosed, (closed, was) => {
    if (!closed || was !== false || restarting() || unsubscribedAway()) return;
    const active = document.activeElement;
    if (active === null || active === document.body || section?.contains(active)) {
      moveFocus(heading, false);
    }
  });

  function open(next: "address" | "restart") {
    setDraft(props.mail.email?.address ?? "");
    setConsent(false);
    setTouched(false);
    setError(null);
    setNote("");
    setForm(next);
    focusAfterRender(() => input);
  }

  function showStored(quiet = false) {
    setForm(null);
    focusAfterRender(() => heading, quiet);
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (blocked() !== null) setTouched(true);
    if (blocked() !== null || busy()) return;
    const restart = restarting();
    const stillStopped = () =>
      `${STILL_STOPPED_NOTE}${isClosed() ? "." : ", or you can use a different address."}`;
    setBusy(true);
    setError(null);
    setNote("");
    try {
      const res = await fetch(`${props.apiUrl}/api/claim/member/email`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          memberGuestId: props.member.guestId,
          email: draft(),
          consentVersion: GUEST_EMAIL_CONSENT.version,
        }),
      });
      if (!res.ok) {
        const refusal = await refusalOf(res);
        if (refusal === "member") {
          props.onMemberRequired();
          return;
        }
        if (refusal === "closed") {
          setServerClosed(true);
          setRemovedAddress(null);
          if (restart) {
            setNote(stillStopped());
            showStored();
          } else if (unsubscribedAway()) {
            setError(TAKES_BACK_ONLY);
          }
          return;
        }
        setError(
          refusal === "invalid"
            ? INVALID_ADDRESS
            : refusal === "outdated"
              ? "This page is out of date. Please reload it and try again."
              : "Couldn’t save your email. Please try again.",
        );
        return;
      }
      const answer: unknown = await res.json().catch(() => null);
      const read = readMail(answer);
      const sent = parseGuestEmail(draft()) ?? draft().trim();
      const saved: MemberMail =
        read.email === null ? { ...read, email: { address: sent, source: "guest" } } : read;
      const coming =
        typeof answer === "object" &&
        answer !== null &&
        "emailComing" in answer &&
        answer.emailComing === true;
      props.onChange(saved);
      setRemovedAddress(null);
      setNote(
        saved.delivery === "stopped" ? stillStopped() : savedNote(saved.delivery, coming, restart),
      );
      showStored();
    } catch {
      setError("Couldn’t save your email. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(quiet = false) {
    if (busy()) return;
    const hostsAdded = props.mail.email?.source === "organiser_attested";
    const removed = props.mail.email?.address ?? null;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${props.apiUrl}/api/claim/member/email`, {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberGuestId: props.member.guestId }),
      });
      if (!res.ok) {
        if ((await refusalOf(res)) === "member") {
          props.onMemberRequired();
          return;
        }
        setError("Couldn’t remove your email. Please try again.");
        return;
      }
      props.onChange({
        email: null,
        delivery: props.mail.delivery === "account" ? "account" : null,
      });
      setNote(
        hostsAdded
          ? isClosed()
            ? REMOVED_HOSTS_NOTE_CLOSED
            : REMOVED_HOSTS_NOTE
          : REMOVED_OWN_NOTE,
      );
      setRemovedAddress(isClosed() ? removed : null);
      setDraft(isClosed() && removed !== null ? removed : "");
      setConsent(false);
      setTouched(false);
      showStored(quiet);
    } catch {
      setError("Couldn’t remove your email. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      ref={section}
      class={`border-gold/30 border px-5 py-6 text-left max-[20rem]:px-3 ${props.class ?? ""}`}
      aria-labelledby={headingId}
    >
      <h3
        id={headingId}
        ref={heading}
        tabindex={-1}
        class="font-display text-gold-ink text-ui-lg leading-ui-tight mb-1 font-light italic"
      >
        Wedding emails
      </h3>
      <output
        class={[
          "text-text-muted text-ui-sm leading-ui-normal block font-light",
          {
            "mb-3": status() !== "" && (formStands() || props.mail.email !== null),
          },
        ]}
      >
        {status()}
      </output>
      <Show
        when={stored()}
        fallback={
          <Show when={formStands()}>
            <form class="flex flex-col gap-3" onSubmit={(e) => void save(e)}>
              <Show when={note() === "" && !restarting()}>
                <p class="text-text-muted text-ui-sm leading-ui-normal font-light">
                  {props.mail.delivery === "account"
                    ? `${TO_ACCOUNT} An address you add here is used only if we have none for that account.`
                    : unsubscribedAway()
                      ? UNSUBSCRIBED_AWAY
                      : "Optional. Add your email so your hosts can send you news about the wedding through Cire."}
                </p>
              </Show>
              <div>
                <label for={inputId} class="font-body text-text-muted text-ui-sm block">
                  Your email, {props.member.firstName}
                </label>
                <Input
                  fill="ink"
                  size="touch"
                  class="mt-1.5"
                  id={inputId}
                  ref={input}
                  type="email"
                  value={draft()}
                  onInput={(e) => {
                    setDraft(e.currentTarget.value);
                    if (address() !== "invalid") setTouched(false);
                  }}
                  onBlur={() => setTouched(true)}
                  name="email"
                  autocomplete="email"
                  spellcheck="false"
                  readonly={restarting() || (isClosed() && !unsubscribedAway())}
                  disabled={busy()}
                  aria-invalid={showInvalid() || refused() ? "true" : undefined}
                  aria-describedby={describedBy()}
                />
                <Show when={showInvalid()}>
                  <p id={invalidId} class="text-error text-ui-sm mt-1.5">
                    {INVALID_ADDRESS}
                  </p>
                </Show>
              </div>
              <Checkbox
                box="native"
                size="sm"
                checked={consent()}
                onChange={setConsent}
                disabled={busy()}
                label={
                  <>
                    {GUEST_EMAIL_CONSENT.text} See our{" "}
                    <a
                      href="/privacy/"
                      target="_blank"
                      rel="noopener noreferrer"
                      class={proseLinkClass()}
                    >
                      privacy notice
                      <span class="sr-only"> (opens in a new tab)</span>
                    </a>
                    .
                  </>
                }
              />
              <span
                class="flex flex-wrap items-center gap-2"
                onClick={(e) => {
                  if (blocked() !== null && e.target.closest("button[type=submit]")) {
                    setTouched(true);
                  }
                }}
              >
                <Button
                  type="submit"
                  variant="cta"
                  disabled={busy()}
                  aria-disabled={blocked() !== null ? "true" : undefined}
                  aria-describedby={blocked() !== null ? reasonId : undefined}
                >
                  {busy()
                    ? "Saving…"
                    : restarting()
                      ? "Start emails again"
                      : props.mail.email
                        ? "Use this email"
                        : isClosed()
                          ? "Put it back"
                          : "Add email"}
                </Button>
                <Show when={props.mail.email}>
                  <Button
                    variant="touchLink"
                    type="button"
                    onClick={(e) => showStored(pressedByPointer(e))}
                    disabled={busy()}
                  >
                    Keep it as it is
                  </Button>
                </Show>
              </span>
              <Show when={blocked()}>
                {(reason) => (
                  <p id={reasonId} class="text-text-muted text-ui-sm leading-ui-normal font-light">
                    {reason()}
                  </p>
                )}
              </Show>
            </form>
          </Show>
        }
      >
        {(address) => (
          <div class="flex flex-col gap-3">
            <p class="text-text text-ui-base font-light break-all">{address().address}</p>
            <p class="text-text-muted text-ui-sm leading-ui-normal font-light">
              {address().source === "guest" ? "You added this. " : "Your hosts added this. "}
              {aboutStored(props.mail, isClosed())}
            </p>
            <span class="flex flex-wrap items-center gap-x-4 gap-y-1">
              <Show
                when={props.mail.delivery === "stopped" || props.mail.delivery === "unsubscribed"}
              >
                <Button
                  variant="touchLink"
                  type="button"
                  onClick={() => open("restart")}
                  disabled={busy()}
                >
                  Start emails again
                </Button>
              </Show>
              <Show when={!isClosed()}>
                <Button
                  variant="touchLink"
                  type="button"
                  onClick={() => open("address")}
                  disabled={busy()}
                >
                  Change email
                </Button>
              </Show>
              <Button
                variant="touchLink"
                type="button"
                onClick={(e) => void remove(pressedByPointer(e))}
                disabled={busy()}
              >
                {busy() ? "Removing…" : "Remove email"}
              </Button>
            </span>
          </div>
        )}
      </Show>
      <Show when={error()}>
        <Notice id={errorId} size="inline" tone="danger" alert class="mt-3">
          {error()}
        </Notice>
      </Show>
    </section>
  );
}
