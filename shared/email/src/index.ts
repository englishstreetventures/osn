export {
  EmailService,
  EmailError,
  replyToProblem,
  type EmailServiceImpl,
  type KeyedBatchResult,
  type SendEmailInput,
} from "./service";

export {
  makeCloudflareEmailLive,
  cloudflareSenderProblem,
  type CloudflareEmailConfig,
} from "./cloudflare";

export { makeResendEmailLive, resendApiUrlProblem, type ResendEmailConfig } from "./resend";

export { makeLogEmailLive, type LogEmailTransport, type RecordedEmail } from "./log";

export { makeNoopEmailLive } from "./noop";

export {
  renderTemplate,
  GUEST_FRAME_FIELDS,
  GUEST_MAIL_TROUBLES,
  GUEST_TEMPLATES,
  type ChangeNoticeData,
  type GuestContent,
  type GuestMailFrame,
  type GuestMailTrouble,
  type GuestTemplate,
  type EmailTemplate,
  type EmailTemplateData,
  type EmailTemplateDataMap,
  type RenderedEmail,
} from "./templates";

export { plainName } from "./templates/guest-frame";

export { singleLine } from "./templates/single-line";

export {
  EMAIL_METRICS,
  metricEmailSendAttempt,
  metricEmailSendDuration,
  metricEmailRenderDuration,
  metricEmailDispatchStatus,
  classifyHttpStatus,
  type EmailOutcome,
  type EmailRenderOutcome,
  type EmailHttpStatusClass,
} from "./metrics";
