import Button from "@cire/ui/button";
import { EnquiryDetailsBox } from "@cire/ui/enquiry-details";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Field } from "@shared/ui/ui/field";
import { Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { Textarea } from "@shared/ui/ui/textarea";
import { createEffect, createSignal, createUniqueId, Show } from "solid-js";

import { redirectToLogin } from "../lib/api";
import {
  enquiryErrorMessage,
  EnquiryApiError,
  type EnquiryReach,
  fetchEnquiryReach,
  openEnquiry,
} from "../lib/enquiries-api";
import { type EnquiryListItem, upsertCachedEnquiry } from "../lib/enquiries-store";
import {
  chosenDetails,
  type DetailsDraft,
  EMPTY_DRAFT,
  guestsProblem,
  previewDetails,
} from "../lib/enquiry-draft";
import { haptic } from "../lib/touch-feedback";
import { invalidateVendors } from "../lib/vendors-store";
import EnquireDetails from "./EnquireDetails";

interface EnquireDialogProps {
  open: boolean;
  weddingId: string;
  directoryVendorId: string;
  category: string;
  vendorName: string;
  onClose: () => void;
  onSent?: (item: EnquiryListItem) => void;
}

export default function EnquireDialog(props: EnquireDialogProps) {
  const { authFetch } = useAuth();
  const [message, setMessage] = createSignal("");
  const [sending, setSending] = createSignal(false);
  const [reach, setReach] = createSignal<EnquiryReach | null>(null);
  const [refusedForEmail, setRefusedForEmail] = createSignal(false);
  const [draft, setDraft] = createSignal<DetailsDraft>(EMPTY_DRAFT);
  const [eventsChanged, setEventsChanged] = createSignal(false);
  const [areaRefused, setAreaRefused] = createSignal(false);
  let areaBox: HTMLInputElement | undefined;
  createEffect(
    () => [props.open, props.weddingId, props.directoryVendorId] as const,
    ([open, weddingId, directoryVendorId]) => {
      setReach(null);
      setRefusedForEmail(false);
      setDraft(EMPTY_DRAFT);
      setEventsChanged(false);
      setAreaRefused(false);
      if (!open) return;
      const controller = new AbortController();
      let current = true;
      const load = async () => {
        const answer = await fetchEnquiryReach(
          authFetch,
          weddingId,
          directoryVendorId,
          controller.signal,
        );
        if (current) setReach(answer);
      };
      void load();
      return () => {
        current = false;
        controller.abort();
      };
    },
  );
  const repliesByEmail = () => refusedForEmail() || reach()?.repliesByEmail === true;
  const canReceive = () => reach()?.canReceive !== false;
  const enquired = () => reach()?.sharing?.enquired ?? null;
  const canWrite = () => enquired() !== "stands" && (enquired() !== null || canReceive());
  const sharing = () => (enquired() === null && canReceive() ? reach()?.sharing : undefined);
  const noticeId = createUniqueId();

  const notice = (): string | null => {
    if (enquired() === "stands") {
      return "You've already enquired with this vendor. Find it under Enquiries.";
    }
    if (enquired() === "can_move") {
      return "You've already enquired with this vendor. Send moves your first message into a conversation in Cire; what you write here isn't sent.";
    }
    if (!canReceive()) {
      return "This vendor can't take enquiries yet: their listing has no email address.";
    }
    const lines: string[] = [];
    if (eventsChanged()) lines.push("Your events changed. Check what this vendor will get.");
    if (repliesByEmail()) {
      lines.push("This vendor replies by email and will receive your email address.");
    }
    if (eventsChanged() || refusedForEmail()) lines.push("Send again to go ahead.");
    return lines.length > 0 ? lines.join(" ") : null;
  };

  const changeDraft = (next: Partial<DetailsDraft>) => {
    if (next.area !== undefined && next.area !== draft().area) setAreaRefused(false);
    setDraft((now) => ({ ...now, ...next }));
  };

  const readAgain = async () => {
    const answer = await fetchEnquiryReach(authFetch, props.weddingId, props.directoryVendorId);
    if (answer.sharing) setReach(answer);
  };

  const dismiss = () => {
    if (!props.open) return;
    haptic("dismiss");
    props.onClose();
  };

  const handleSend = async () => {
    const text = message().trim();
    if (!text || sending()) return;
    const offered = sharing();
    const moving = enquired() === "can_move";
    setSending(true);
    setEventsChanged(false);
    try {
      const item = await openEnquiry(authFetch, props.weddingId, {
        directoryVendorId: props.directoryVendorId,
        category: props.category,
        message: text,
        vendorName: props.vendorName,
        repliesByEmailShown: repliesByEmail(),
        details: offered && chosenDetails(offered, draft()),
      });
      upsertCachedEnquiry(props.weddingId, item);
      invalidateVendors(props.weddingId);
      if (moving && item.routing === "email") {
        haptic("reject");
        toast.error("Nothing was sent: this vendor still replies by email.");
      } else {
        haptic("commit");
        toast.success(moving ? "Your enquiry is now a conversation in Cire" : "Enquiry sent");
      }
      props.onSent?.(item);
      setMessage("");
      props.onClose();
    } catch (err) {
      if (err instanceof EnquiryApiError && err.status === 401) {
        redirectToLogin();
      } else {
        haptic("reject");
        const code = err instanceof EnquiryApiError ? err.code : "";
        if (code === "replies_by_email") {
          setRefusedForEmail(true);
        } else if (code === "event_details_changed") {
          await readAgain();
          setEventsChanged(true);
        } else if (code === "already_enquired") {
          setReach((now) =>
            now?.sharing ? { ...now, sharing: { ...now.sharing, enquired: "stands" } } : now,
          );
          await readAgain();
        } else if (code === "area_names_place") {
          setAreaRefused(true);
          areaBox?.focus();
        } else {
          toast.error(enquiryErrorMessage(err));
        }
      }
    } finally {
      setSending(false);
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

      <Field label="Your message">
        {(field) => (
          <Textarea
            {...field}
            aria-describedby={
              [notice() ? noticeId : undefined, field["aria-describedby"]]
                .filter(Boolean)
                .join(" ") || undefined
            }
            disabled={!canWrite()}
            value={message()}
            onInput={(e) => setMessage(e.currentTarget.value)}
            placeholder="Introduce yourselves and ask your question…"
            rows={5}
          />
        )}
      </Field>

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
            <EnquiryDetailsBox
              title="What this vendor will get"
              details={previewDetails(offered(), draft())}
            >
              <p class="text-text-muted text-ui-xs">
                {repliesByEmail()
                  ? "Your message, your wedding's name and your email address always go."
                  : "Your message, your wedding's name, its currency and the service always go."}
              </p>
            </EnquiryDetailsBox>
          </>
        )}
      </Show>

      <Show when={notice()}>
        {(line) => (
          <Notice tone="info" size="sm" id={noticeId} alert={refusedForEmail() || eventsChanged()}>
            {line()}
          </Notice>
        )}
      </Show>

      <div class="flex items-center gap-3">
        <Button
          variant="primary"
          size="sm"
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
        <Button variant="bare" type="button" onClick={dismiss}>
          Cancel
        </Button>
      </div>
    </Modal>
  );
}
