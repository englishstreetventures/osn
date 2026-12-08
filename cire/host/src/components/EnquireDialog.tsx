import Button from "@cire/ui/button";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Field } from "@shared/ui/ui/field";
import { Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { Textarea } from "@shared/ui/ui/textarea";
import { createEffect, createSignal, createUniqueId, on, onCleanup, Show } from "solid-js";

import { redirectToLogin } from "../lib/api";
import {
  enquiryErrorMessage,
  EnquiryApiError,
  type EnquiryReach,
  fetchEnquiryReach,
  openEnquiry,
} from "../lib/enquiries-api";
import { type EnquiryListItem, upsertCachedEnquiry } from "../lib/enquiries-store";
import { haptic } from "../lib/touch-feedback";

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
  // What cire-api says of this listing before the couple sends, read each
  // time the dialog opens. Until it answers, or when it fails, no line shows
  // and Send stays: the API refuses an email the couple was not told about.
  const [reach, setReach] = createSignal<EnquiryReach | null>(null);
  // Set when a send was refused because the vendor replies by email: the
  // refusal is the notice, so the line shows from it with no second read.
  const [refusedForEmail, setRefusedForEmail] = createSignal(false);
  createEffect(
    on(
      () => [props.open, props.weddingId, props.directoryVendorId] as const,
      ([open, weddingId, directoryVendorId]) => {
        setReach(null);
        setRefusedForEmail(false);
        if (!open) return;
        // A dialog closed, or moved to another listing, before the read
        // answers drops the request, so cire-api can stop its billing call;
        // `current` keeps any answer that still lands out.
        const controller = new AbortController();
        let current = true;
        onCleanup(() => {
          current = false;
          controller.abort();
        });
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
      },
    ),
  );
  const repliesByEmail = () => refusedForEmail() || reach()?.repliesByEmail === true;
  const canReceive = () => reach()?.canReceive !== false;
  const noticeId = createUniqueId();

  /** Close without sending. Every path that abandons the dialog — the scrim,
   *  the Cancel button — goes through here, so the "nothing happened" buzz is
   *  written once. The send path closes without it: a successful send already
   *  confirmed itself, and two buzzes in a row would read as two events. */
  const dismiss = () => {
    haptic("dismiss");
    props.onClose();
  };

  const handleSend = async () => {
    const text = message().trim();
    if (!text || sending()) return;
    setSending(true);
    try {
      const item = await openEnquiry(authFetch, props.weddingId, {
        directoryVendorId: props.directoryVendorId,
        category: props.category,
        message: text,
        vendorName: props.vendorName,
        repliesByEmailShown: repliesByEmail(),
      });
      upsertCachedEnquiry(props.weddingId, item);
      // Sent. The dialog is about to vanish and the toast sits at the edge of
      // vision, so the buzz is what tells the host the message actually left.
      haptic("commit");
      toast.success("Enquiry sent");
      props.onSent?.(item);
      setMessage("");
      props.onClose();
    } catch (err) {
      if (err instanceof EnquiryApiError && err.status === 401) {
        redirectToLogin();
      } else {
        // The dialog stays open with the message still in it — buzz so the
        // host doesn't read the unchanged dialog as "nothing happened yet".
        haptic("reject");
        if (err instanceof EnquiryApiError && err.code === "replies_by_email") {
          // The vendor replies by email and the couple had not been told: the
          // notice in the dialog tells them now, announced, and no toast says
          // it again. Their words stay, and the next Send goes ahead.
          setRefusedForEmail(true);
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
    // Was a `fixed inset-0 z-50` scrim in a `<Portal>`, portalled because the
    // dashboard shell sets `container-type` on its layout boxes — which brings
    // `contain: layout` and makes them the containing block for `position:
    // fixed` descendants. The top layer is outside every stacking context, so
    // there is nothing left to escape and nothing to portal past.
    <Modal
      open={props.open}
      onClose={dismiss}
      labelledBy={titleId}
      class="flex w-full max-w-lg flex-col gap-4"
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
              [!canReceive() || repliesByEmail() ? noticeId : undefined, field["aria-describedby"]]
                .filter(Boolean)
                .join(" ") || undefined
            }
            // Nothing written here could be sent, and the notice says why.
            disabled={!canReceive()}
            value={message()}
            onInput={(e) => setMessage(e.currentTarget.value)}
            placeholder="Introduce yourselves and ask your question…"
            rows={5}
          />
        )}
      </Field>

      {/* Under the message box, beside Send: the read answers after the
          dialog has opened, and a line arriving here moves only the buttons,
          never the box the couple is typing in. */}
      <Show when={!canReceive()}>
        <Notice tone="info" size="sm" id={noticeId}>
          This vendor can't take enquiries yet: their listing has no email address.
        </Notice>
      </Show>
      <Show when={canReceive() && repliesByEmail()}>
        <Notice tone="info" size="sm" id={noticeId} alert={refusedForEmail()}>
          This vendor replies by email and will receive your email address.
          {refusedForEmail() ? " Send again to go ahead." : ""}
        </Notice>
      </Show>

      <div class="flex items-center gap-3">
        <Button
          variant="primary"
          size="sm"
          disabled={sending() || message().trim() === "" || !canReceive()}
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
