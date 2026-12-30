import Button from "@cire/ui/button";
import { EnquiryDetailsBox } from "@cire/ui/enquiry-details";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Field } from "@shared/ui/ui/field";
import { Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { Textarea } from "@shared/ui/ui/textarea";
import { createEffect, createMemo, createSignal, createUniqueId, flush, Show } from "solid-js";

import { isAuthExpired, redirectToLogin } from "../lib/api";
import { isEnquiryDeleted } from "../lib/deleted-enquiries";
import { isVendorDeleted } from "../lib/deleted-vendors";
import { markDirectoryListingEnquired } from "../lib/directory-store";
import {
  enquiryErrorMessage,
  enquiryIsGone,
  enquirySignedOut,
  EnquiryApiError,
  type EnquiryReach,
  type EnquirySharing,
  fetchEnquiryReach,
  listingNotFound,
  movedWords,
  openEnquiry,
  stillWaits,
  VENDOR_GONE,
  waitToSend,
  waitWords,
} from "../lib/enquiries-api";
import { invalidateEnquiries, upsertCachedEnquiry } from "../lib/enquiries-store";
import {
  chosenDetails,
  type DetailsDraft,
  EMPTY_DRAFT,
  guestsProblem,
  keepsNames,
  previewDetails,
} from "../lib/enquiry-draft";
import { ENQUIRY_AUDIENCE_NOTE, ENQUIRY_PRIVACY_NOTE } from "../lib/enquiry-privacy";
import { haptic } from "../lib/touch-feedback";
import {
  type LeavingRows,
  leavingRows,
  noteVendorLeftCire,
  readVendors,
  settleListingDeletes,
} from "../lib/vendor-writes";
import { invalidateVendors, vendorsAccessor } from "../lib/vendors-store";
import EnquireDetails from "./EnquireDetails";

type Reach = EnquiryReach & { leaving?: LeavingRows | null };

const NOTHING_SENT = "Nothing was sent: you've already enquired with this vendor.";
const SENT_TO_NOBODY = "Nothing was sent: this vendor is no longer on Cire.";

const enquiryIsLeaving = (read: Reach | null): boolean => {
  if (!read?.sharing?.enquired || !read.leaving) return false;
  const { vendorId, enquiryId } = read.leaving;
  return (
    (vendorId !== null && isVendorDeleted(vendorId)) ||
    (enquiryId !== null && isEnquiryDeleted(enquiryId))
  );
};
const waitOf = (read: Reach | null): string | null =>
  read?.mustWait && stillWaits(read.mustWait) ? waitWords(read.mustWait) : null;
const toldBy = (read: Reach | null) => (enquiryIsLeaving(read) ? undefined : read?.sharing);

interface EnquireDialogProps {
  open: boolean;
  weddingId: string;
  directoryVendorId: string;
  category: string;
  vendorName: string;
  /** The plan has no vendor list, so nothing here reads one. */
  listLocked?: boolean;
  /** The wedding has this vendor: the enquiry was sent, or an earlier one was found. */
  onInWedding?: (directoryVendorId: string) => void;
  /** The vendor has left Cire: their listing is not in the directory any more. */
  onListingGone?: (directoryVendorId: string) => void;
  onClose: () => void;
}

const BY_EMAIL_LINE = "This vendor replies by email and will receive your email address.";
const SEND_AGAIN = "Send again to go ahead.";
const CHECK_FIRST = {
  events: `Your events changed. Check what this vendor will get. ${SEND_AGAIN}`,
  unread: "Your events changed, and we couldn't read them again. Press Send to try once more.",
  details: `You can now choose what this vendor will get. ${SEND_AGAIN}`,
} as const;

export default function EnquireDialog(props: EnquireDialogProps) {
  const { authFetch } = useAuth();
  const [message, setMessage] = createSignal("");
  const [sending, setSending] = createSignal(false);
  const [reach, setReach] = createSignal<Reach | null>(null);
  const [emailIsNews, setEmailIsNews] = createSignal(false);
  const [draft, setDraft] = createSignal<DetailsDraft>(EMPTY_DRAFT);
  const [checkFirst, setCheckFirst] = createSignal<keyof typeof CHECK_FIRST | null>(null);
  const [foundSent, setFoundSent] = createSignal(false);
  const [foundShut, setFoundShut] = createSignal(false);
  const [foundGone, setFoundGone] = createSignal(false);
  const [areaRefused, setAreaRefused] = createSignal(false);
  const [refusedUntil, setRefusedUntil] = createSignal<string | null>(null);
  let areaBox: HTMLInputElement | undefined;
  let cancelButton: HTMLButtonElement | undefined;
  let sendButton: HTMLButtonElement | undefined;
  let visit = { open: false };
  const listingGone = (weddingId: string, directoryVendorId: string) => {
    noteVendorLeftCire(weddingId, directoryVendorId);
    props.onListingGone?.(directoryVendorId);
  };
  createEffect(
    () => [props.open, props.weddingId, props.directoryVendorId] as const,
    ([open, weddingId, directoryVendorId]) => {
      setReach(null);
      setEmailIsNews(false);
      setDraft(EMPTY_DRAFT);
      setCheckFirst(null);
      setFoundSent(false);
      setFoundShut(false);
      setFoundGone(false);
      setAreaRefused(false);
      setRefusedUntil(null);
      setSending(false);
      const here = { open };
      visit = here;
      if (!open) return;
      const controller = new AbortController();
      const load = async () => {
        const leaving = leavingRows(weddingId, directoryVendorId);
        const answer = await fetchEnquiryReach(authFetch, weddingId, directoryVendorId, {
          signal: controller.signal,
        });
        if (!here.open) return;
        setReach({ ...answer, leaving });
        if (answer.gone) listingGone(weddingId, directoryVendorId);
      };
      void load();
      return () => {
        here.open = false;
        controller.abort();
      };
    },
  );
  const repliesByEmail = () => emailIsNews() || reach()?.repliesByEmail === true;
  const gone = () => foundGone() || reach()?.gone === true;
  const canReceive = () => !gone() && reach()?.canReceive !== false;
  const told = () => toldBy(reach());
  const enquired = () => {
    const stored = told()?.enquired ?? (foundSent() ? "stands" : null);
    return stored === "sender_left" ? "stands" : stored;
  };
  const canWrite = () =>
    !gone() && enquired() !== "stands" && (enquired() !== null || canReceive());
  const sharing = () => (enquired() === null && canReceive() ? told() : undefined);
  const privacyId = createUniqueId();
  const noticeId = createUniqueId();
  const checkId = createUniqueId();
  const waitId = createUniqueId();
  const refusalId = createUniqueId();

  const vendorLine = (): string | null => {
    if (gone()) return foundGone() ? SENT_TO_NOBODY : VENDOR_GONE;
    if (enquired() === "stands") {
      return "You've already enquired with this vendor. Find it under Enquiries.";
    }
    if (enquired() === "can_move") {
      return "You've already enquired with this vendor. Send moves your first message into a conversation in Cire; what you write here isn't sent.";
    }
    if (!canReceive()) {
      return "This vendor can't take enquiries yet: their listing has no email address.";
    }
    if (!repliesByEmail()) return null;
    return emailIsNews() && checkFirst() === null
      ? `${BY_EMAIL_LINE} ${SEND_AGAIN}`
      : BY_EMAIL_LINE;
  };
  const takesNothingNew = () => enquired() !== null || !canReceive();
  const check = () => {
    const why = takesNothingNew() ? null : checkFirst();
    return why && CHECK_FIRST[why];
  };
  const refusal = () => (takesNothingNew() ? null : refusedUntil());
  const standingWait = () =>
    takesNothingNew() || refusedUntil() !== null ? null : waitOf(reach());

  const changeDraft = (next: Partial<DetailsDraft>) => {
    if (next.area !== undefined && next.area !== draft().area) setAreaRefused(false);
    setDraft((now) => ({ ...now, ...next }));
  };

  const preview = createMemo(() => {
    const offered = sharing();
    return offered ? previewDetails(offered, draft()) : {};
  });

  const dismiss = () => {
    if (!props.open) return;
    haptic("dismiss");
    props.onClose();
  };

  const handleSend = async () => {
    const text = message().trim();
    if (!text || sending()) return;
    const here = visit;
    const { weddingId, directoryVendorId, category, vendorName, onInWedding, onClose } = props;
    const offered = sharing();
    const moving = enquired() === "can_move";
    const atPress = reach();
    const repliesByEmailShown = repliesByEmail();
    const details = offered && chosenDetails(offered, draft());

    const readAgain = async (): Promise<EnquirySharing | null> => {
      const { sharing: now, ...answer } = await fetchEnquiryReach(
        authFetch,
        weddingId,
        directoryVendorId,
      );
      if (!now || !here.open) return null;
      setReach({ ...answer, sharing: now });
      setDraft((kept) => keepsNames(now, kept));
      return now;
    };
    const stopFor = (why: keyof typeof CHECK_FIRST) => {
      setCheckFirst(why);
      if (!repliesByEmailShown && repliesByEmail()) setEmailIsNews(true);
    };
    const vendorIsIn = () => {
      const listed = vendorsAccessor(weddingId)()?.some(
        (vendor) => vendor.directoryVendorId === directoryVendorId,
      );
      if (!listed) invalidateVendors(weddingId);
      if (!props.listLocked) readVendors(weddingId, authFetch);
      markDirectoryListingEnquired(weddingId, directoryVendorId);
      onInWedding?.(directoryVendorId);
    };
    const sayFound = () => {
      if (!here.open) {
        toast.error(NOTHING_SENT);
        return;
      }
      setFoundSent(true);
      if (document.activeElement === document.body) cancelButton?.focus();
    };
    const showFound = async () => {
      haptic("reject");
      vendorIsIn();
      invalidateEnquiries(weddingId);
      sayFound();
      if (here.open) await readAgain();
    };

    setSending(true);
    setCheckFirst(null);
    setRefusedUntil(null);
    if (emailIsNews()) {
      setReach((now) => Object.assign({ canReceive: true }, now, { repliesByEmail: true }));
      setEmailIsNews(false);
    }
    try {
      if (leavingRows(weddingId, directoryVendorId)) {
        if (!moving) {
          const now = await fetchEnquiryReach(authFetch, weddingId, directoryVendorId);
          const wait = waitOf(now.mustWait === undefined ? atPress : now);
          if (wait !== null) {
            haptic("reject");
            if (here.open) setRefusedUntil(wait);
            else toast.error(wait);
            return;
          }
          if (now.gone) throw new EnquiryApiError("listing_not_found", 404);
          if (!now.canReceive) {
            if (!here.open) throw new EnquiryApiError("vendor_cannot_receive", 409);
            haptic("reject");
            setReach({ ...now, leaving: leavingRows(weddingId, directoryVendorId) });
            setFoundShut(true);
            if (document.activeElement === document.body) cancelButton?.focus();
            return;
          }
          if (now.repliesByEmail && !repliesByEmailShown) {
            throw new EnquiryApiError("replies_by_email", 409);
          }
        }
        await settleListingDeletes(weddingId, directoryVendorId);
      }
      const read = () => (here.open ? reach() : atPress);
      if (enquiryIsLeaving(read()) && here.open) {
        const now = await readAgain();
        if (now && (now.events.length > 0 || now.guestCountEstimate !== null)) {
          stopFor("details");
          return;
        }
      }
      if (!moving && toldBy(read())?.enquired) {
        haptic("reject");
        return sayFound();
      }
      const { alreadyThere, ...item } = await openEnquiry(authFetch, weddingId, {
        directoryVendorId,
        category,
        message: text,
        vendorName,
        repliesByEmailShown,
        details,
      });
      if (alreadyThere && !moving) {
        await showFound();
        return;
      }
      vendorIsIn();
      upsertCachedEnquiry(weddingId, item);
      if (moving && item.routing === "email") {
        haptic("reject");
        toast.error("Nothing was sent: your enquiry is still an email.");
      } else {
        haptic("commit");
        toast.success(moving ? movedWords(item) : "Enquiry sent");
      }
      if (!here.open) return;
      setMessage("");
      onClose();
    } catch (err) {
      const code = err instanceof EnquiryApiError ? err.code : "";
      if (isAuthExpired(err) || enquirySignedOut(err)) {
        redirectToLogin();
      } else if (code === "already_enquired") {
        await showFound();
      } else if (listingNotFound(err) || enquiryIsGone(err)) {
        haptic("reject");
        listingGone(weddingId, directoryVendorId);
        if (!here.open) {
          toast.error(SENT_TO_NOBODY);
          return;
        }
        setFoundGone(true);
        if (document.activeElement === document.body) cancelButton?.focus();
      } else {
        haptic("reject");
        if (!here.open) {
          toast.error(enquiryErrorMessage(err));
        } else if (code === "replies_by_email") {
          setEmailIsNews(true);
        } else if (code === "event_details_changed") {
          stopFor((await readAgain()) ? "events" : "unread");
        } else if (code === "area_names_place") {
          setAreaRefused(true);
          areaBox?.focus();
        } else if (waitToSend(err) !== null) {
          if (moving) await readAgain();
          if (takesNothingNew()) toast.error(enquiryErrorMessage(err));
          else setRefusedUntil(waitToSend(err));
        } else {
          toast.error(enquiryErrorMessage(err));
        }
      }
    } finally {
      if (here.open) {
        setSending(false);
        flush();
        if (check() || refusal() !== null) {
          if (document.activeElement === document.body) sendButton?.focus();
          sendButton?.scrollIntoView({ block: "nearest" });
        }
      }
    }
  };

  const titleId = createUniqueId();

  return (
    <Modal
      open={props.open}
      onClose={dismiss}
      labelledBy={titleId}
      class="mt-[7.5vh] flex w-full max-w-lg flex-col gap-4"
    >
      <header class="flex flex-col gap-1">
        <h3 id={titleId} class="font-display text-text text-ui-lg font-light">
          Enquire with {props.vendorName}
        </h3>
      </header>

      <p id={privacyId} class="text-text-muted text-ui-sm leading-ui-normal">
        {ENQUIRY_PRIVACY_NOTE}
      </p>

      <Field label="Your message" hint={canWrite() ? ENQUIRY_AUDIENCE_NOTE : undefined}>
        {(field) => (
          <Textarea
            {...field}
            aria-describedby={[
              standingWait() ? waitId : undefined,
              vendorLine() ? noticeId : undefined,
              check() ? checkId : undefined,
              refusal() ? refusalId : undefined,
              field["aria-describedby"],
              privacyId,
            ]
              .filter(Boolean)
              .join(" ")}
            disabled={!canWrite()}
            value={message()}
            onInput={(e) => setMessage(e.currentTarget.value)}
            maxlength={8000}
            placeholder="Introduce yourselves and ask your question…"
            rows={5}
          />
        )}
      </Field>

      <Show when={standingWait()}>
        {(line) => (
          <Notice tone="info" size="sm" id={waitId}>
            {line()}
          </Notice>
        )}
      </Show>

      <Show when={sharing()}>
        {(offered) => (
          <>
            <EnquireDetails
              sharing={offered()}
              draft={draft()}
              onChange={changeDraft}
              areaRefused={areaRefused()}
              areaRef={(el) => {
                areaBox = el;
              }}
            />
            <EnquiryDetailsBox title="What this vendor will get" details={preview()} nested>
              <p class="text-text-muted text-ui-xs">
                {repliesByEmail()
                  ? "Your message, your wedding's name, its currency, the service and your email address always go."
                  : "Your message, your wedding's name, its currency and the service always go."}
              </p>
            </EnquiryDetailsBox>
          </>
        )}
      </Show>

      <Show when={vendorLine()} keyed>
        {(line) => (
          <Notice
            tone="info"
            size="sm"
            id={noticeId}
            alert={
              gone() ||
              emailIsNews() ||
              foundSent() ||
              (foundShut() && enquired() === null) ||
              (checkFirst() !== null && takesNothingNew())
            }
          >
            {line}
          </Notice>
        )}
      </Show>

      <Show when={check()}>
        {(line) => (
          <Notice tone="info" size="sm" id={checkId} alert>
            {line()}
          </Notice>
        )}
      </Show>

      <Show when={refusal()}>
        {(line) => (
          <Notice tone="info" size="sm" id={refusalId} alert>
            {line()}
          </Notice>
        )}
      </Show>

      <div class="flex items-center gap-3 max-[20rem]:flex-wrap">
        <Button
          variant="primary"
          size="sm"
          class="scroll-mb-6"
          ref={(el: HTMLButtonElement) => {
            sendButton = el;
          }}
          disabled={
            sending() ||
            message().trim() === "" ||
            !canWrite() ||
            (sharing() !== undefined && guestsProblem(draft()))
          }
          onClick={() => void handleSend()}
        >
          {sending() ? "Sending…" : "Send"}
        </Button>
        <Button
          variant="bare"
          type="button"
          ref={(el: HTMLButtonElement) => {
            cancelButton = el;
          }}
          onClick={dismiss}
        >
          Cancel
        </Button>
      </div>
    </Modal>
  );
}
