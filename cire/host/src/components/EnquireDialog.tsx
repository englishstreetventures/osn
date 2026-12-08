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
  const [reach, setReach] = createSignal<EnquiryReach | null>(null);
  const [refusedForEmail, setRefusedForEmail] = createSignal(false);
  createEffect(
    on(
      () => [props.open, props.weddingId, props.directoryVendorId] as const,
      ([open, weddingId, directoryVendorId]) => {
        setReach(null);
        setRefusedForEmail(false);
        if (!open) return;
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
      haptic("commit");
      toast.success("Enquiry sent");
      props.onSent?.(item);
      setMessage("");
      props.onClose();
    } catch (err) {
      if (err instanceof EnquiryApiError && err.status === 401) {
        redirectToLogin();
      } else {
        haptic("reject");
        if (err instanceof EnquiryApiError && err.code === "replies_by_email") {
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
            disabled={!canReceive()}
            value={message()}
            onInput={(e) => setMessage(e.currentTarget.value)}
            placeholder="Introduce yourselves and ask your question…"
            rows={5}
          />
        )}
      </Field>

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
