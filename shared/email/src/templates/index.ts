/**
 * Email template catalogue.
 *
 * Every outbound email OSN sends originates from one of these templates.
 * Adding a new outbound email requires (a) adding a `template` literal to
 * the union, (b) a typed `data` shape, and (c) a renderer. The service
 * layer's metric attribute union is kept in lockstep via a compile-time
 * check in `../metrics.ts`.
 *
 * Renderers are pure functions: they take `data`, return
 * `{ subject, text, html }`. No I/O, no DB. Worker-safe.
 */

import {
  type AccountDataLinkData,
  type AccountDeletedData,
  type AccountDeletionCancelledData,
  type AccountDeletionScheduledData,
  type DeletionPlanLine,
  type KeptAfterDeletion,
  type OrganisationAfterDeletion,
  type OrganisationOwnershipReceivedData,
  renderAccountDataLink,
  renderAccountDeleted,
  renderAccountDeletionCancelled,
  renderAccountDeletionScheduled,
  renderOrganisationOwnershipReceived,
} from "./account-deletion";
import { type ChangeNoticeData, renderChangeNotice } from "./change-notice";
import {
  renderEnquiryNew,
  renderEnquiryReply,
  renderEnquiryQuote,
  type EnquiryNewData,
  type EnquiryNewEmailOnlyData,
  type EnquiryNewThreadData,
  type EnquiryReplyData,
  type EnquiryQuoteData,
} from "./enquiry";
import {
  renderRegistryGiftSummary,
  type RegistryGiftSummaryData,
  type RegistryGiftSummaryGift,
  type RegistryGiftSummaryTotal,
} from "./gift-summary";
import {
  type GuestAddressConfirmationData,
  renderGuestAddressConfirmation,
} from "./guest-address-confirmation";
import { type GuestAddressSavedData, renderGuestAddressSaved } from "./guest-address-saved";
import { GUEST_FRAME_FIELDS, type GuestMailFrame } from "./guest-frame";
import {
  GUEST_MAIL_TROUBLES,
  type GuestMailFailingData,
  type GuestMailTrouble,
  renderGuestMailFailing,
} from "./guest-mail-failing";
import {
  type LinkData,
  type RecoveryLinkData,
  type RegistrationLinkData,
  renderEmailChangeLink,
  renderRecoveryLink,
  renderRegistrationLink,
  renderStepUpLink,
  type StepUpLinkData,
} from "./link";
import {
  type OrganisationInviteData,
  type OrganisationOwnershipOfferData,
  renderOrganisationInvite,
  renderOrganisationOwnershipOffer,
} from "./organisation-invite";
import { renderR2ReconcileAlert, type R2ReconcileAlertData } from "./r2-reconcile-alert";
import {
  type RegistryPayoutHolderErasedData,
  renderRegistryPayoutHolderErased,
} from "./registry-payout-holder-erased";
import {
  type RegistryPayoutRetiredAudience,
  type RegistryPayoutRetiredData,
  type RegistryPayoutRetiredReason,
  renderRegistryPayoutRetired,
} from "./registry-payout-retired";
import {
  renderRsvpChangeDigest,
  type RsvpChangeDigestData,
  type RsvpDigestChangeKind,
} from "./rsvp-digest";
import {
  type EmailChangedData,
  type InstanceNameData,
  type RecoveryUsedData,
  renderCrossDeviceLogin,
  renderEmailChanged,
  renderPasskeyAdded,
  renderPasskeyRemoved,
  renderRecoveryConsumed,
  renderRecoveryGenerated,
  renderRecoveryUsed,
  renderTotpDisabled,
  renderTotpEnrolled,
} from "./security";
import { singleLine } from "./single-line";
import { renderSupportAnswer, type SupportAnswerData } from "./support-answer";
import {
  renderSupportAnswerWaiting,
  type SupportAnswerWaitingData,
} from "./support-answer-waiting";
import { renderSupportOwnerLimit, type SupportOwnerLimitData } from "./support-owner-limit";
import { renderSupportOwnerTickets, type SupportOwnerTicketsData } from "./support-owner-tickets";
import { renderUpgradeRefund, type UpgradeRefundData } from "./upgrade-refund";
import { renderVendorClaimInvite, type VendorClaimInviteData } from "./vendor-claim";
import {
  renderVendorClaimReviewPending,
  type VendorClaimReviewPendingData,
} from "./vendor-claim-review";
import {
  renderWeddingDeleteStarted,
  renderWeddingOwnerChange,
  type WeddingDeleteStartedData,
  type WeddingOwnerAudience,
  type WeddingOwnerChangeData,
  type WeddingOwnerNewRole,
} from "./wedding-owner";

/** Canonical list of templates. Keep sorted; one per outbound auth email. */
export type EmailTemplate =
  | "account-data-link"
  | "account-deleted"
  | "account-deletion-cancelled"
  | "account-deletion-scheduled"
  | "change-notice"
  | "enquiry-new"
  | "enquiry-reply"
  | "enquiry-quote"
  | "guest-address-confirmation"
  | "guest-address-saved"
  | "guest-mail-failing"
  | "link-email-change"
  | "link-recovery"
  | "link-registration"
  | "link-step-up"
  | "organisation-invite"
  | "organisation-ownership-offer"
  | "organisation-ownership-received"
  | "recovery-generated"
  | "recovery-consumed"
  | "recovery-used"
  | "passkey-added"
  | "passkey-removed"
  | "totp-enrolled"
  | "totp-disabled"
  | "cross-device-login"
  | "email-changed"
  | "r2-reconcile-alert"
  | "registry-gift-summary"
  | "registry-payout-holder-erased"
  | "registry-payout-retired"
  | "rsvp-change-digest"
  | "support-answer"
  | "support-answer-waiting"
  | "support-owner-limit"
  | "support-owner-tickets"
  | "upgrade-refund"
  | "vendor-claim-invite"
  | "vendor-claim-review-pending"
  | "wedding-delete-started"
  | "wedding-owner-change";

/**
 * The account emails osn-api sends to an account holder. Each names the
 * identity instance it comes from, from `instanceName` in its data.
 */
export type AccountEmailTemplate =
  | "account-data-link"
  | "account-deleted"
  | "account-deletion-cancelled"
  | "account-deletion-scheduled"
  | "change-notice"
  | "link-email-change"
  | "link-recovery"
  | "link-registration"
  | "link-step-up"
  | "organisation-invite"
  | "organisation-ownership-offer"
  | "organisation-ownership-received"
  | "recovery-generated"
  | "recovery-consumed"
  | "recovery-used"
  | "passkey-added"
  | "passkey-removed"
  | "totp-enrolled"
  | "totp-disabled"
  | "cross-device-login"
  | "email-changed";

/** Typed data bag per template. Extend the map when adding a template. */
export interface EmailTemplateDataMap {
  "account-data-link": AccountDataLinkData;
  "account-deleted": AccountDeletedData;
  "account-deletion-cancelled": AccountDeletionCancelledData;
  "account-deletion-scheduled": AccountDeletionScheduledData;
  "change-notice": ChangeNoticeData;
  "enquiry-new": EnquiryNewData;
  "enquiry-reply": EnquiryReplyData;
  "enquiry-quote": EnquiryQuoteData;
  "guest-address-confirmation": GuestAddressConfirmationData;
  "guest-address-saved": GuestAddressSavedData;
  "guest-mail-failing": GuestMailFailingData;
  "link-email-change": LinkData;
  "link-recovery": RecoveryLinkData;
  "link-registration": RegistrationLinkData;
  "link-step-up": StepUpLinkData;
  "organisation-invite": OrganisationInviteData;
  "organisation-ownership-offer": OrganisationOwnershipOfferData;
  "organisation-ownership-received": OrganisationOwnershipReceivedData;
  "recovery-generated": InstanceNameData;
  "recovery-consumed": InstanceNameData;
  "recovery-used": RecoveryUsedData;
  "passkey-added": InstanceNameData;
  "passkey-removed": InstanceNameData;
  "totp-enrolled": InstanceNameData;
  "totp-disabled": InstanceNameData;
  "cross-device-login": InstanceNameData;
  "email-changed": EmailChangedData;
  "r2-reconcile-alert": R2ReconcileAlertData;
  "registry-gift-summary": RegistryGiftSummaryData;
  "registry-payout-holder-erased": RegistryPayoutHolderErasedData;
  "registry-payout-retired": RegistryPayoutRetiredData;
  "rsvp-change-digest": RsvpChangeDigestData;
  "support-answer": SupportAnswerData;
  "support-answer-waiting": SupportAnswerWaitingData;
  "support-owner-limit": SupportOwnerLimitData;
  "support-owner-tickets": SupportOwnerTicketsData;
  "upgrade-refund": UpgradeRefundData;
  "vendor-claim-invite": VendorClaimInviteData;
  "vendor-claim-review-pending": VendorClaimReviewPendingData;
  "wedding-delete-started": WeddingDeleteStartedData;
  "wedding-owner-change": WeddingOwnerChangeData;
}

export type EmailTemplateData<T extends EmailTemplate> = EmailTemplateDataMap[T];

/**
 * The emails a wedding sends its guests. Every one goes through cire's guest
 * comms pipeline, which fills the {@link GuestMailFrame}, and carries an
 * unsubscribe link and header.
 */
export type GuestTemplate = {
  [T in EmailTemplate]: EmailTemplateDataMap[T] extends GuestMailFrame ? T : never;
}[EmailTemplate];

/** Every {@link GuestTemplate}, at run time. */
export const GUEST_TEMPLATES = [
  "guest-address-confirmation",
  "guest-address-saved",
] as const satisfies readonly GuestTemplate[];

/** A guest template's data without the frame the pipeline fills. */
export type GuestContent<T extends GuestTemplate> = Omit<
  EmailTemplateDataMap[T],
  (typeof GUEST_FRAME_FIELDS)[number]
>;

/** Rendered email — what the transport sends to the provider. */
export interface RenderedEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  /**
   * Extra message headers, e.g. `List-Unsubscribe`. The Resend transport sends
   * them; the Cloudflare and log transports do not. Values must hold no line
   * break — the renderer strips them.
   */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * Renders a template. Its subject goes through {@link singleLine}, whatever the
 * data holds, so a renderer cleans no subject of its own. Every transport takes
 * its subject from here.
 */
export function renderTemplate<T extends EmailTemplate>(
  template: T,
  data: EmailTemplateData<T>,
): RenderedEmail {
  const rendered = dispatch(template, data);
  return { ...rendered, subject: singleLine(rendered.subject) };
}

function dispatch<T extends EmailTemplate>(template: T, data: EmailTemplateData<T>): RenderedEmail {
  switch (template) {
    case "account-data-link":
      return renderAccountDataLink(data as EmailTemplateData<"account-data-link">);
    case "account-deleted":
      return renderAccountDeleted(data as EmailTemplateData<"account-deleted">);
    case "account-deletion-cancelled":
      return renderAccountDeletionCancelled(
        data as EmailTemplateData<"account-deletion-cancelled">,
      );
    case "account-deletion-scheduled":
      return renderAccountDeletionScheduled(
        data as EmailTemplateData<"account-deletion-scheduled">,
      );
    case "change-notice":
      return renderChangeNotice(data as EmailTemplateData<"change-notice">);
    case "organisation-invite":
      return renderOrganisationInvite(data as EmailTemplateData<"organisation-invite">);
    case "organisation-ownership-offer":
      return renderOrganisationOwnershipOffer(
        data as EmailTemplateData<"organisation-ownership-offer">,
      );
    case "organisation-ownership-received":
      return renderOrganisationOwnershipReceived(
        data as EmailTemplateData<"organisation-ownership-received">,
      );
    case "enquiry-new":
      return renderEnquiryNew(data as EmailTemplateData<"enquiry-new">);
    case "enquiry-reply":
      return renderEnquiryReply(data as EmailTemplateData<"enquiry-reply">);
    case "enquiry-quote":
      return renderEnquiryQuote(data as EmailTemplateData<"enquiry-quote">);
    case "guest-address-confirmation":
      return renderGuestAddressConfirmation(
        data as EmailTemplateData<"guest-address-confirmation">,
      );
    case "guest-address-saved":
      return renderGuestAddressSaved(data as EmailTemplateData<"guest-address-saved">);
    case "guest-mail-failing":
      return renderGuestMailFailing(data as EmailTemplateData<"guest-mail-failing">);
    case "link-recovery":
      return renderRecoveryLink(data as EmailTemplateData<"link-recovery">);
    case "link-registration":
      return renderRegistrationLink(data as EmailTemplateData<"link-registration">);
    case "link-step-up":
      return renderStepUpLink(data as EmailTemplateData<"link-step-up">);
    case "link-email-change":
      return renderEmailChangeLink(data as EmailTemplateData<"link-email-change">);
    case "recovery-generated":
      return renderRecoveryGenerated(data as EmailTemplateData<"recovery-generated">);
    case "recovery-consumed":
      return renderRecoveryConsumed(data as EmailTemplateData<"recovery-consumed">);
    case "recovery-used":
      return renderRecoveryUsed(data as EmailTemplateData<"recovery-used">);
    case "passkey-added":
      return renderPasskeyAdded(data as EmailTemplateData<"passkey-added">);
    case "passkey-removed":
      return renderPasskeyRemoved(data as EmailTemplateData<"passkey-removed">);
    case "totp-enrolled":
      return renderTotpEnrolled(data as EmailTemplateData<"totp-enrolled">);
    case "totp-disabled":
      return renderTotpDisabled(data as EmailTemplateData<"totp-disabled">);
    case "cross-device-login":
      return renderCrossDeviceLogin(data as EmailTemplateData<"cross-device-login">);
    case "email-changed":
      return renderEmailChanged(data as EmailTemplateData<"email-changed">);
    case "r2-reconcile-alert":
      return renderR2ReconcileAlert(data as EmailTemplateData<"r2-reconcile-alert">);
    case "registry-gift-summary":
      return renderRegistryGiftSummary(data as EmailTemplateData<"registry-gift-summary">);
    case "registry-payout-holder-erased":
      return renderRegistryPayoutHolderErased(
        data as EmailTemplateData<"registry-payout-holder-erased">,
      );
    case "registry-payout-retired":
      return renderRegistryPayoutRetired(data as EmailTemplateData<"registry-payout-retired">);
    case "rsvp-change-digest":
      return renderRsvpChangeDigest(data as EmailTemplateData<"rsvp-change-digest">);
    case "support-answer":
      return renderSupportAnswer(data as EmailTemplateData<"support-answer">);
    case "support-answer-waiting":
      return renderSupportAnswerWaiting(data as EmailTemplateData<"support-answer-waiting">);
    case "support-owner-limit":
      return renderSupportOwnerLimit(data as EmailTemplateData<"support-owner-limit">);
    case "support-owner-tickets":
      return renderSupportOwnerTickets(data as EmailTemplateData<"support-owner-tickets">);
    case "upgrade-refund":
      return renderUpgradeRefund(data as EmailTemplateData<"upgrade-refund">);
    case "vendor-claim-invite":
      return renderVendorClaimInvite(data as EmailTemplateData<"vendor-claim-invite">);
    case "vendor-claim-review-pending":
      return renderVendorClaimReviewPending(
        data as EmailTemplateData<"vendor-claim-review-pending">,
      );
    case "wedding-delete-started":
      return renderWeddingDeleteStarted(data as EmailTemplateData<"wedding-delete-started">);
    case "wedding-owner-change":
      return renderWeddingOwnerChange(data as EmailTemplateData<"wedding-owner-change">);
  }
  const _exhaustive: never = template;
  return _exhaustive;
}

export { GUEST_FRAME_FIELDS, GUEST_MAIL_TROUBLES };

export {
  renderAccountDataLink,
  renderAccountDeleted,
  renderAccountDeletionCancelled,
  renderAccountDeletionScheduled,
  renderChangeNotice,
  renderOrganisationInvite,
  renderOrganisationOwnershipOffer,
  renderOrganisationOwnershipReceived,
  renderEnquiryNew,
  renderEnquiryReply,
  renderEnquiryQuote,
  renderGuestAddressConfirmation,
  renderGuestAddressSaved,
  renderGuestMailFailing,
  renderRecoveryLink,
  renderRegistrationLink,
  renderStepUpLink,
  renderEmailChangeLink,
  renderRecoveryGenerated,
  renderRecoveryConsumed,
  renderRecoveryUsed,
  renderPasskeyAdded,
  renderPasskeyRemoved,
  renderTotpEnrolled,
  renderTotpDisabled,
  renderCrossDeviceLogin,
  renderEmailChanged,
  renderR2ReconcileAlert,
  renderRegistryGiftSummary,
  renderRegistryPayoutHolderErased,
  renderRegistryPayoutRetired,
  renderRsvpChangeDigest,
  renderSupportAnswer,
  renderSupportAnswerWaiting,
  renderSupportOwnerLimit,
  renderSupportOwnerTickets,
  renderVendorClaimInvite,
  renderVendorClaimReviewPending,
  renderWeddingDeleteStarted,
  renderUpgradeRefund,
  renderWeddingOwnerChange,
};

export type {
  AccountDataLinkData,
  AccountDeletedData,
  AccountDeletionCancelledData,
  AccountDeletionScheduledData,
  ChangeNoticeData,
  DeletionPlanLine,
  KeptAfterDeletion,
  OrganisationAfterDeletion,
  OrganisationInviteData,
  OrganisationOwnershipOfferData,
  OrganisationOwnershipReceivedData,
  EmailChangedData,
  EnquiryNewData,
  EnquiryNewEmailOnlyData,
  EnquiryNewThreadData,
  GuestAddressConfirmationData,
  GuestAddressSavedData,
  GuestMailFailingData,
  GuestMailFrame,
  GuestMailTrouble,
  InstanceNameData,
  LinkData,
  RecoveryLinkData,
  RegistrationLinkData,
  StepUpLinkData,
  EnquiryReplyData,
  EnquiryQuoteData,
  R2ReconcileAlertData,
  RecoveryUsedData,
  RegistryGiftSummaryData,
  RegistryGiftSummaryGift,
  RegistryGiftSummaryTotal,
  RegistryPayoutHolderErasedData,
  RegistryPayoutRetiredAudience,
  RegistryPayoutRetiredData,
  RegistryPayoutRetiredReason,
  RsvpChangeDigestData,
  RsvpDigestChangeKind,
  SupportAnswerData,
  SupportAnswerWaitingData,
  SupportOwnerLimitData,
  SupportOwnerTicketsData,
  UpgradeRefundData,
  VendorClaimInviteData,
  VendorClaimReviewPendingData,
  WeddingDeleteStartedData,
  WeddingOwnerAudience,
  WeddingOwnerChangeData,
  WeddingOwnerNewRole,
};
