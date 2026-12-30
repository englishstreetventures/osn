import Button from "@cire/ui/button";
import { toast } from "@shared/toast";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { type Accessor, createSignal, flush, onCleanup, Show } from "solid-js";

import { apiUrl, type AuthFetch, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { overtakeBooking } from "../lib/booking";
import { ROW_FORM_CLASS } from "../lib/form-field";
import { haptic } from "../lib/touch-feedback";
import {
  INVITE_TIMEOUT_MS,
  type InviteKind,
  type InvitePanel,
  inviteKind,
  type InviteRefusal,
  inviteRefusal,
  inviteSent,
  noAnswer,
  notSent,
  type RefusalAnswer,
  sendLabel,
} from "../lib/vendor-invite";
import { holdInvite, inVendorTurn, isInviteOut } from "../lib/vendor-turns";
import { vendorKey } from "../lib/vendor-writes";
import { peekCachedVendors, type VendorRow } from "../lib/vendors-store";

/** The one invite panel a page of vendors has open, and what it sends. */
export interface VendorInvites {
  /** The vendor's panel, or `null` while it is shut. */
  of: (vendorId: string) => InvitePanel | null;
  /** What the vendor's panel sends next. */
  kindOf: (vendor: VendorRow) => InviteKind;
  address: Accessor<string>;
  type: (address: string) => void;
  open: (vendor: VendorRow) => void;
  /** Shut it, and hand focus to the button that opened it. */
  close: () => void;
  /** Shut the vendor's panel because what it stood in has gone. */
  drop: (vendorId: string) => void;
  send: (vendor: VendorRow) => Promise<void>;
}

/**
 * List a vendor in the directory, or send their claim invite again. An answer
 * touches only the panel it was sent from: with that one shut, a refusal is a
 * toast that names the vendor. Call it as the page is set up.
 */
export function createVendorInvites(options: {
  weddingId: string;
  authFetch: AuthFetch;
  /** Fold what the server answered into the list. */
  land: (fold: (vendors: VendorRow[]) => VendorRow[]) => void;
  /** Read the vendors again. */
  reread: () => void;
}): VendorInvites {
  const { weddingId, authFetch, land, reread } = options;
  const [panel, setPanel] = createSignal<InvitePanel | null>(null);
  const [address, setAddress] = createSignal("");
  let up = true;
  onCleanup(() => {
    up = false;
  });

  const of = (vendorId: string) => {
    const open = panel();
    return open?.vendorId === vendorId ? open : null;
  };
  const kindOf = (vendor: VendorRow) =>
    inviteKind(of(vendor.id)?.opened ?? "list", vendor.inviteEmail);

  const close = () => {
    const vendorId = panel()?.vendorId ?? "";
    setPanel(null);
    flush();
    const opener =
      document.querySelector<HTMLElement>(`[data-invite-key="${CSS.escape(vendorId)}"]`) ??
      document.querySelector<HTMLElement>(`[data-edit-key="${CSS.escape(vendorKey(vendorId))}"]`);
    opener?.focus({ preventScroll: true });
  };

  const send = async (vendor: VendorRow) => {
    if (!of(vendor.id) || isInviteOut(vendor.id)) return;
    const kind = kindOf(vendor);
    const email = address().trim();
    const row = () => peekCachedVendors(weddingId)?.find((x) => x.id === vendor.id) ?? vendor;
    const isOpen = () => up && of(vendor.id) !== null;
    const tell = (change: Partial<InvitePanel>) =>
      setPanel((open) => (open?.vendorId === vendor.id ? { ...open, ...change } : open));
    const refuse = (refusal: InviteRefusal) => {
      haptic("reject");
      if (isOpen()) tell({ refusal });
      else toast.error(`${row().name}: ${refusal.words}`);
    };
    const post = async () => {
      const { name, category } = row();
      const path = `/vendors/${encodeURIComponent(vendor.id)}/${kind === "list" ? "list-in-directory" : "invite"}`;
      const res = await authFetch(apiUrl(weddingPath(weddingId, path)), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(kind === "list" ? { name, email, categories: [category] } : { email }),
        signal: AbortSignal.timeout(INVITE_TIMEOUT_MS),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        const answer = (await res.json().catch(() => ({}))) as RefusalAnswer;
        if (answer.addressChanged)
          land((vs) => vs.map((x) => (x.id === vendor.id ? { ...x, inviteEmail: email } : x)));
        refuse(inviteRefusal(kind, email, res.status, answer));
        if (res.status === 409) reread();
        return;
      }
      const { invited, ...listed } = (await res.json()) as {
        directoryVendorId?: string;
        invited: boolean;
      };
      land((vs) =>
        vs.map((x) => (x.id === vendor.id ? { ...x, ...listed, inviteEmail: email } : x)),
      );
      if (!invited) return refuse(notSent(kind, email));
      haptic("commit");
      if (!isOpen()) return;
      tell({ sent: inviteSent(kind, name, email) });
      flush();
      if (document.activeElement === document.body)
        document.querySelector<HTMLElement>("[data-invite-done]")?.focus({ preventScroll: true });
    };

    tell({ refusal: null });
    overtakeBooking(vendor.id);
    const release = holdInvite(vendor.id);
    try {
      await inVendorTurn(vendor.id, post);
    } catch (err) {
      if (isAuthExpired(err)) redirectToLogin();
      else if (err instanceof DOMException && err.name === "TimeoutError") {
        refuse(noAnswer(kind));
        reread();
      } else refuse(inviteRefusal(kind, email, 0));
    } finally {
      release();
    }
  };

  return {
    of,
    kindOf,
    address,
    type: (next) => setAddress(next),
    open: (vendor) => {
      const listed = vendor.directoryVendorId !== null;
      setAddress((listed ? vendor.inviteEmail : vendor.email) ?? "");
      setPanel({
        vendorId: vendor.id,
        opened: listed ? "again" : "list",
        refusal: null,
        sent: null,
      });
    },
    close,
    drop: (vendorId) => setPanel((open) => (open?.vendorId === vendorId ? null : open)),
    send,
  };
}

/** The panel itself: the address to send to, then that it went. */
export default function VendorInvite(props: { vendor: VendorRow; invites: VendorInvites }) {
  const panel = () => props.invites.of(props.vendor.id);
  const kind = () => props.invites.kindOf(props.vendor);
  const noteId = () => `invite-note-${props.vendor.id}`;
  return (
    <div class={`${ROW_FORM_CLASS} flex-col`}>
      <output class={panel()?.sent ? "text-text text-ui-sm block wrap-anywhere" : "sr-only"}>
        {panel()?.sent}
      </output>
      <Show
        when={panel()?.sent}
        fallback={
          <form
            aria-label={`Invite ${props.vendor.name}`}
            onSubmit={(e) => {
              e.preventDefault();
              void props.invites.send(props.vendor);
            }}
            class="flex w-full flex-wrap items-end gap-3"
          >
            <Show when={panel()?.refusal}>
              {(refusal) => (
                <Notice tone={refusal().tone} size="sm" alert class="w-full wrap-anywhere">
                  {refusal().words}
                </Notice>
              )}
            </Show>
            <Field label="Vendor email (for claim invite)" class="w-56">
              {(field) => (
                <Input
                  {...field}
                  size="form-compact"
                  type="email"
                  required
                  aria-describedby={
                    [field["aria-describedby"], kind() === "again" && noteId()]
                      .filter(Boolean)
                      .join(" ") || undefined
                  }
                  value={props.invites.address()}
                  onInput={(e) => props.invites.type(e.currentTarget.value)}
                  placeholder="vendor@example.com"
                />
              )}
            </Field>
            <div class="flex items-end gap-2 max-[20rem]:flex-wrap">
              <Button
                type="submit"
                variant="primary"
                size="form"
                aria-disabled={isInviteOut(props.vendor.id) ? "true" : undefined}
              >
                {sendLabel(kind(), isInviteOut(props.vendor.id))}
              </Button>
              <Button variant="quiet" size="form" onClick={props.invites.close}>
                Cancel
              </Button>
            </div>
            <Show when={kind() === "again"}>
              <p id={noteId()} class="text-text-muted text-ui-sm w-full">
                If you change the address, the link sent to the old one stops working.
              </p>
            </Show>
          </form>
        }
      >
        <Button variant="quiet" size="sm" data-invite-done onClick={props.invites.close}>
          Done
        </Button>
      </Show>
    </div>
  );
}
