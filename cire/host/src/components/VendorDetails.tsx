import Button, { proseLinkClass } from "@cire/ui/button";
import { Field } from "@shared/ui/ui/field";
import { Select } from "@shared/ui/ui/select";
import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";

import { statusWord, VENDOR_STATUSES, type VendorStatus } from "../lib/vendor-words";
import { vendorKey } from "../lib/vendor-writes";
import type { VendorRow } from "../lib/vendors-store";

const mailTo = (address: string) => `mailto:${encodeURIComponent(address).replaceAll("%40", "@")}`;

/** A button that opens one of a vendor's forms, and whether it has. */
export interface Opens {
  open: boolean;
  onToggle: () => void;
}

/**
 * One vendor, opened from the lists: where they stand, their quote, how to
 * reach them, their notes and their budget items, then what can be done.
 */
export default function VendorDetails(props: {
  vendor: VendorRow;
  /** The status to show, which a booking still out is ahead of. */
  status: string;
  /** An amount in the wedding's currency; `null` until it is read, when no quote is shown. */
  money: ((minor: number) => string) | null;
  canEdit?: boolean;
  onStatus: (status: VendorStatus) => void;
  /** What the budget holds for them. */
  figures: JSX.Element;
  edit: Opens & { saving: boolean };
  /** Absent where a budget item cannot name a vendor. */
  budget?: Opens;
  /** Absent once their listing is claimed. */
  invite?: Opens;
  /** The vendor had a listing and deleted it. */
  leftCire?: boolean;
  /** Absent for a vendor with no listing. */
  onEnquire?: () => void;
  onDelete: (click: MouseEvent) => void;
  /** The forms those buttons open. */
  children: JSX.Element;
}) {
  const named = (act: string) => `${act} ${props.vendor.name}`;
  return (
    <div class="flex flex-col gap-4" data-testid="vendor-details">
      <div class="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <Show
          when={props.vendor.quotedMinor !== null}
          fallback={<p class="text-text-muted text-ui-base">No quote yet</p>}
        >
          <Show when={props.money}>
            {(money) => (
              <p class="text-text text-ui-lg leading-ui-tight min-w-0 font-light wrap-anywhere">
                {money()(props.vendor.quotedMinor ?? 0)}
                <span class="text-text-muted text-ui-sm"> quoted</span>
              </p>
            )}
          </Show>
        </Show>
        <Show
          when={props.canEdit}
          fallback={
            <Show
              when={props.status !== "quoted" || props.vendor.quotedMinor === null || !props.money}
            >
              <p class="text-text text-ui-base">{statusWord(props.status)}</p>
            </Show>
          }
        >
          <Field label="Status" class="w-40">
            {(field) => (
              <Select
                size="form-compact"
                class="w-full"
                {...field}
                aria-label={`Status for ${props.vendor.name}`}
                data-status-key={props.vendor.id}
                value={props.status}
                disabled={props.edit.saving}
                onChange={(e) => props.onStatus(e.currentTarget.value as VendorStatus)}
              >
                <For each={VENDOR_STATUSES}>
                  {(status) => <option value={status.key}>{status.label}</option>}
                </For>
              </Select>
            )}
          </Field>
        </Show>
      </div>

      <Show when={props.vendor.contactName ?? props.vendor.email ?? props.vendor.phone}>
        <ul class="text-ui-base flex flex-col items-start gap-1">
          <Show when={props.vendor.contactName}>
            {(name) => (
              <li dir="auto" class="text-text wrap-anywhere">
                {name()}
              </li>
            )}
          </Show>
          <Show when={props.vendor.email}>
            {(email) => (
              <li>
                <a href={mailTo(email())} class={`${proseLinkClass()} wrap-anywhere`}>
                  {email()}
                </a>
              </li>
            )}
          </Show>
          <Show when={props.vendor.phone}>
            {(phone) => (
              <li>
                <a
                  href={`tel:${phone().replaceAll(/[^\d+*#,]/g, "")}`}
                  class={`${proseLinkClass()} wrap-anywhere`}
                >
                  {phone()}
                </a>
              </li>
            )}
          </Show>
        </ul>
      </Show>

      <Show when={props.vendor.notes}>
        {(notes) => (
          <p class="text-text-muted text-ui-base max-w-prose wrap-anywhere whitespace-pre-line">
            Notes: <bdi>{notes()}</bdi>
          </p>
        )}
      </Show>

      {props.figures}

      <Show when={props.leftCire}>
        <p class="text-text-muted text-ui-base">No longer on Cire</p>
      </Show>

      <Show when={props.canEdit}>
        <div class="flex flex-col">
          <div class="flex flex-wrap gap-2">
            <Button
              variant="quiet"
              size="sm"
              type="button"
              aria-label={named("Edit")}
              aria-expanded={props.edit.open ? "true" : "false"}
              aria-disabled={props.edit.saving ? "true" : undefined}
              data-edit-key={vendorKey(props.vendor.id)}
              onClick={() => props.edit.onToggle()}
            >
              Edit
            </Button>
            <Show when={props.budget}>
              {(budget) => (
                <Button
                  variant="quiet"
                  size="sm"
                  type="button"
                  aria-label={named("Budget for")}
                  aria-expanded={budget().open ? "true" : "false"}
                  data-budget-key={props.vendor.id}
                  onClick={() => budget().onToggle()}
                >
                  Budget
                </Button>
              )}
            </Show>
            <Show when={props.invite}>
              {(invite) => (
                <Button
                  variant="quiet"
                  size="sm"
                  type="button"
                  aria-label={
                    props.vendor.directoryVendorId
                      ? named("Send invite again to")
                      : `List in directory: ${props.vendor.name}`
                  }
                  aria-expanded={invite().open ? "true" : "false"}
                  data-invite-key={props.vendor.id}
                  onClick={() => invite().onToggle()}
                >
                  {props.vendor.directoryVendorId ? "Send invite again" : "List in directory"}
                </Button>
              )}
            </Show>
            <Show when={props.onEnquire}>
              <Button
                variant="quiet"
                size="sm"
                type="button"
                aria-label={named("Enquire with")}
                onClick={() => props.onEnquire?.()}
              >
                Enquire
              </Button>
            </Show>
            <Button
              variant="quietDanger"
              size="sm"
              type="button"
              aria-label={named("Delete")}
              onClick={(e) => props.onDelete(e)}
            >
              Delete
            </Button>
          </div>
          {props.children}
        </div>
      </Show>
    </div>
  );
}
